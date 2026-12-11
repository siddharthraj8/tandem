# Tandem: real-time collaborative kanban board (SPEC)

Working name: Tandem. Rename this file to `SPEC.md` in the new repo root. It is the source of truth. Read it at the start of every session. If the code and this file disagree, stop and ask before changing either.

## 1. Overview

A kanban board that several people use at the same time. When one person moves a card, everyone else sees it happen live. You can see who is on the board, who is editing which card, and even watch a teammate's drag as it happens. Every change is saved and shown in an activity history.

Audience: small teams of 2 to 6 people (student teams, early startups).

What this project is meant to demonstrate:
- Distributed state: a server-ordered operation log, optimistic updates with rollback, deterministic conflict handling, and reconnect with resync.
- Frontend engineering: a pure reducer with an optimistic layer, drag and drop with mouse, touch and keyboard, performance on large columns, and accessibility.
- Design taste: a distinct visual identity built around one idea (section 7), not a template.

Out of scope for version 1: comments, attachments, labels, due dates, multi-instance scaling, offline persistence across page reloads.

## 2. Stack

- Monorepo with npm workspaces: `shared`, `api`, `web`
- TypeScript (strict mode) everywhere
- API: Node.js, Hono (or Express), the `ws` library for WebSockets
- Database: PostgreSQL, raw SQL via the `postgres` library, no ORM
- Validation: Zod, with all message and op schemas in `shared`
- Card ordering: the `fractional-indexing` package
- Frontend: React, Vite, a single store (Zustand or `useReducer` with context), `@dnd-kit/core` for drag and drop, `@tanstack/react-virtual` for long columns
- Styling: plain CSS with custom properties (design tokens) or CSS modules. No component library and no unmodified Tailwind defaults.
- Fonts: self-hosted through Fontsource (no external font requests)
- Tests: Vitest (unit and integration), Playwright with `@axe-core/playwright` (end to end and accessibility)
- Local: Docker Compose for Postgres
- Deployment: Postgres on Neon or Supabase, the API on Fly.io or Railway (long-lived WebSocket connections are needed, so not serverless), the frontend on Vercel or Cloudflare Pages. Avoid hosts that sleep the API when idle.

## 3. Core rules (never violate)

1. The server is the single authority on order. Every committed change is an op with a per-board `seq` that is assigned inside the same database transaction that applies it. Ops for one board are serialized by locking the board row (`UPDATE boards SET seq = seq + 1 ... RETURNING seq`).
2. The `ops` table is append-only. The `columns` and `cards` tables are the materialized result of the ops, and replaying all ops for a board must reproduce them exactly (a test proves it).
3. Ops carry intent (for example "place after card X"), never computed positions. The server computes fractional-index keys inside the transaction and broadcasts the resolved position.
4. Every client op has a client-generated `opId` (UUID). The server applies each `opId` at most once per board and replies with the stored result on a duplicate.
5. Broadcast only after the transaction commits, in `seq` order.
6. Clients apply committed ops strictly in `seq` order. A gap in `seq` triggers a resync, never a guess.
7. Permissions are checked on the server for every op and every WebSocket message. Role changes and removals take effect immediately.
8. Ephemeral messages (presence, drag state, editing indicators) are never persisted and never change board state.
9. Every incoming WebSocket message is validated with Zod. Invalid input produces an error message, never a crash.
10. No tokens, passwords, or invite secrets in logs. Invite tokens are stored hashed.

## 4. Working agreement for the agent

- Build one module at a time, in order. Do not start the next module or add features that were not requested.
- For each module: explain the plan and key decisions in under 15 lines, wait for approval, implement with tests, run the tests, summarize how to verify.
- Write code without comments. Use clear naming instead.
- Ask before deviating from this spec.
- After each module, explain in plain language the concepts an interviewer would ask about.
- For UI modules, follow section 7 exactly. If a choice is not covered there, pick the option that is least like a generic SaaS template and say what you chose.

## 5. Project structure

```
tandem/
  SPEC.md
  README.md
  docker-compose.yml
  package.json
  shared/
    src/
      ops.ts
      messages.ts
      limits.ts
      index.ts
  api/
    src/
      config/
      db/
        migrations/
        client.ts
        migrate.ts
      middleware/
      routes/
      services/
        ops/
        boards/
        invites/
      ws/
        gateway.ts
        rooms.ts
        presence.ts
      lib/
      app.ts
      server.ts
    tests/
  web/
    src/
      design/
      state/
      net/
      components/
      pages/
      lib/
    e2e/
```

## 6. Data model

```sql
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE board_members (
  board_id uuid NOT NULL REFERENCES boards(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  marker_index int NOT NULL CHECK (marker_index BETWEEN 0 AND 5),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id),
  UNIQUE (board_id, marker_index)
);

CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id),
  token_hash text UNIQUE NOT NULL,
  role text NOT NULL CHECK (role IN ('editor', 'viewer')),
  expires_at timestamptz NOT NULL,
  max_uses int NOT NULL DEFAULT 10 CHECK (max_uses > 0),
  uses int NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES users(id),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (uses <= max_uses)
);

CREATE TABLE columns (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
  position text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE cards (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id),
  column_id uuid NOT NULL REFERENCES columns(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  position text NOT NULL,
  desc_version int NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE ops (
  board_id uuid NOT NULL REFERENCES boards(id),
  seq bigint NOT NULL,
  op_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, seq),
  UNIQUE (board_id, op_id)
);

CREATE INDEX cards_board_column_idx ON cards (board_id, column_id, position, id) WHERE deleted_at IS NULL;
CREATE INDEX columns_board_idx ON columns (board_id, position, id) WHERE deleted_at IS NULL;
CREATE INDEX members_user_idx ON board_members (user_id);
```

Notes:
- A board has at most 6 members. Each member gets a stable `marker_index` (0 to 5) that maps to a color and a shape in the UI (section 7).
- Card and column ids are generated by the client, so optimistic creates have a stable id before the server confirms. The server validates that they are UUIDs and not already used.
- Ordering is `ORDER BY position, id`. The id tie-break is a safety net. Because the server computes positions under the board lock, two concurrent inserts into the same gap never receive the same key.
- Deletes are soft (`deleted_at`). Op payloads for card operations carry a title snapshot, so activity text still reads correctly after a card is deleted or renamed.
- Limits (in `shared/limits.ts`, enforced on the server): 12 columns per board, 500 cards per column, 2,000 cards per board, 16 KB per WebSocket message.

## 7. Design direction

This section is binding for all UI work. The goal is an interface that looks designed for this product and does not resemble a generic generated page.

### The one idea
Color on this board means who, never what. Columns, cards, and statuses are neutral. The only color on the board belongs to people: each collaborator has a color and a shape, and wherever they act, their marker appears. The memorable moment is watching a teammate's drag: their card lifts out of its column in their color, and a slot opens in the column where they are hovering. Everything else stays quiet.

### Palette (named tokens)
- Mist `#E9EDF0`: board background
- Channel `#DDE3E8`: column wells (recessed surfaces)
- Sheet `#FCFDFD`: cards and drawers
- Ink `#1E2A44`: primary text and icons
- Slate `#4F5E73`: secondary text (verify at least 4.5:1 on both Mist and Channel, and darken if it fails)
- Edge `#C5CED7`: 1px card edges and dividers
- Brick `#B3322A`: errors and destructive actions only

Collaborator markers (color, then shape, in `marker_index` order):
0. Cobalt `#2F63D9`, circle
1. Amber `#E3A008`, square
2. Viridian `#1B8F63`, triangle
3. Magenta `#C03577`, diamond
4. Violet `#6A4BD6`, plus
5. Teal `#0F8B99`, hexagon

Rules: marker colors are used for fills, edges, and outlines, never for body text. A person is always identified by shape and name as well as color, so the interface works without color vision. Focus rings are a 2px Cobalt ring with a 2px Sheet offset.

### Type
- Titles (board title, column titles, drawer headings): Schibsted Grotesk, weights 600 and 700, slightly tight tracking.
- Interface and card text: Atkinson Hyperlegible Next (use Atkinson Hyperlegible if the Next variant is unavailable), weights 400, 500, 700. It was designed for legibility, which supports the accessibility story.
- Scale in px: 13, 15 (card text and base), 17, 22, 32. Line height 1.4 for body text, 1.2 for titles. Tabular numerals for counts and timestamps.
- Sentence case everywhere. No all-caps labels, no tracked-out eyebrows above headings, no monospace for small labels, no arrows appended to button text, no middle-dot-joined meta strings.

### Shape and surface
- Radius follows a hierarchy: column channels 12px, cards 6px, buttons and inputs 6px, popovers 8px. Markers are their own shapes.
- Cards sit flat with a 1px Edge outline and no resting shadow. Only a card in motion (being dragged by you) casts a shadow, so shadow means "this is moving". A card being dragged by a teammate shows an outline and a name flag in their color instead.
- No gradients, glass effects, or decorative blur.
- Column wells are recessed (Channel on Mist) and have no border.

### Layout
Wide screens:

```
+----------------------------------------------------------------------------+
| Tandem   Sprint board                         (o)(#)(^)  Invite people  Menu |
+--------------------------------------------------------+-------------------+
|  To do  4        In progress  2       Review  1        | Activity          |
|  +-----------+   +-----------+        +-----------+    | (o) Sid moved     |
|  | card      |   | card      |        | card      |    |  "Fix login" to   |
|  +-----------+   +-----------+        +-----------+    |  Review           |
|  | card      |   | card      |                         | (^) Maya added    |
|  +-----------+   +-----------+                         |  "Seed data"      |
|  Add card                                              |                   |
+--------------------------------------------------------+-------------------+
```

- The board is left-aligned, with columns of fixed width (about 300px) in a horizontal scroll area. The activity rail is 320px, collapsible, and each entry starts with the actor's marker.
- Narrow screens: columns become snap-scrolling panels about 85% of the viewport width, the activity rail becomes a bottom sheet, and every card has a "Move to" menu as an alternative to dragging.
- Cards show the title, a two-line description preview if present, and a footer with the last person to touch the card (marker and name) and a relative time. No priority colors, labels, or avatars made of initials only.

### Live behavior (the memorable part)
- Presence: a cluster of member markers in the top bar. Online members are solid, offline members are outlined.
- Editing: a card being edited by someone gets a 3px edge notch in their color and a small name flag.
- Remote drag: when a teammate drags, the original card dims, a lifted copy in their color floats over the target column with their name, and a slot opens at the position they hover over. The slot follows their target (column and neighbor), not their pixel position, so it is correct on any screen size.
- Remote move highlight: after a teammate's drop, the card settles into place and its left edge shows their color, fading over about 1.2 seconds.

### Motion
- No entrance animations and no staggered reveals. No hover transitions on cards.
- Motion only answers an action: the settle animation after a drop (FLIP technique, 160 to 200ms ease-out), the remote highlight fade, and the opening of the drawer.
- `prefers-reduced-motion`: no FLIP, no fades, no interpolation; changes are instant.

### Copy
Plain verbs, active voice, sentence case. An action keeps the same name everywhere.
- Buttons: "Add card", "Add column", "Invite people", "Copy invite link", "Keep mine", "Use theirs", "Move to".
- Empty board: "This board has no columns yet. Add one to start."
- Empty column: "Nothing here. Drag a card in or add one."
- Rejected move: "Couldn't move 'Fix login'. Maya deleted it."
- Description conflict: "Maya changed this description while you were editing. Keep yours or use theirs."
- Connection lost: "Connection lost. Edits you make now will be sent when you're back."
- Viewer role: "You can view this board. Ask the owner for edit access."
- No apologies in errors, no vague messages, no filler.

### Content and demo
Seed the demo board with realistic cards for a small student startup (for example "Draft pricing page", "Fix login redirect on Safari", "Interview 3 users"), not lorem ipsum.

### What to avoid
Cream background with a serif and terracotta accent; near-black background with a neon accent; purple-blue gradients; identical rounded cards with soft grey shadows everywhere; emoji as icons; unmodified Tailwind or shadcn defaults; stock Inter with an indigo accent; a marketing hero before the product. If the board itself is the first screen after login, that is intended.

## 8. Protocol

WebSocket endpoint: `/ws`. Auth: the client first calls `POST /ws-ticket` (with its JWT) to get a single-use ticket valid for 30 seconds, then connects to `/ws?ticket=...`. Tokens never appear in WebSocket URLs.

Client to server:
| type | payload | purpose |
| --- | --- | --- |
| `hello` | `{ boardId, lastSeq }` | join a board room and request catch-up |
| `op` | `{ opId, op }` | request a change |
| `presence` | `{ editingCardId?, drag? }` | ephemeral state, where `drag = { cardId, columnId, afterCardId } or null` |
| `ping` | `{}` | heartbeat |

Server to client:
| type | payload | purpose |
| --- | --- | --- |
| `replay` | `{ ops[], seq }` | committed ops after `lastSeq` |
| `snapshot` | `{ state, seq }` | full state when `lastSeq` is too old or invalid |
| `op` | `{ seq, opId, actorId, op }` | a committed op, sent to everyone including the sender |
| `reject` | `{ opId, code, message, latest? }` | an op was refused |
| `presence` | `{ members: { userId, online, editingCardId, drag }[] }` | ephemeral state of everyone |
| `member` | `{ userId, role | removed }` | membership change |
| `error` | `{ code, message }` | protocol errors |
| `pong` | `{}` | heartbeat reply |

Op types (all carry a title snapshot where a card or column is involved):
- `column.create`, `column.rename`, `column.move`, `column.delete` (rejected with `COLUMN_NOT_EMPTY` if it still has cards)
- `card.create`, `card.update` (title and or description), `card.move`, `card.delete`

Move intent: `card.move = { cardId, toColumnId, afterCardId | null }`, where null means the top of the column. If `afterCardId` is missing, deleted, or in another column when the server applies the op, the card is placed at the end of the target column. `column.move` works the same way with `afterColumnId`.

Reject codes: `FORBIDDEN`, `NOT_FOUND`, `COLUMN_NOT_EMPTY`, `CONFLICT`, `LIMIT_EXCEEDED`, `INVALID`.

### Conflict rules
- Moves and title edits: last writer wins by `seq`. Everyone converges because the server decides the order.
- Description edits: carry `baseDescVersion`. If it does not match the card's current `desc_version`, the server replies `CONFLICT` with the latest description and version, and the UI offers "Keep mine" or "Use theirs".
- Any op on a deleted card or column is rejected with `NOT_FOUND`, and the client rolls back.
- Duplicate `opId`: the server returns the original result and applies nothing.

### Applying an op (server)
1. Validate the message with Zod, check the connection's board and rate limit.
2. Begin a transaction. Look up the op id in `ops`; if found, return the stored result.
3. Lock the board row and increment `seq`.
4. Check the actor's role from `board_members`.
5. Resolve intent into concrete changes (positions from `fractional-indexing`), enforce limits, and update `columns` or `cards`.
6. Insert the op into `ops` with the resolved payload.
7. Commit, then broadcast the `op` message to the room in `seq` order. On any failure, roll back and send `reject` to the sender only.

### Reconnect and resync (client)
1. The client keeps `lastSeq` (the highest contiguous committed seq it applied) and a queue of unacknowledged ops.
2. On connect it sends `hello` with `lastSeq`. The server replies with `replay` if the gap is at most 1,000 ops, otherwise `snapshot`.
3. While resyncing, incoming `op` messages are buffered and applied in order after the replay.
4. Unacknowledged ops are resent after the replay. Duplicates are harmless because of `opId`.
5. Reconnect uses exponential backoff with jitter (starting at 500ms, capped at 10s). Heartbeat: ping every 15 seconds, and the server drops connections silent for 30 seconds.
6. Initial board load is `GET /boards/:id`, which returns the state and its `seq`. The client then sends `hello` with that seq, so ops committed in between are replayed.

### Presence (server)
In-memory per room. Join, leave, and heartbeat timeouts update it. Presence messages are rate limited (at most 20 per second per connection), and the server broadcasts coalesced updates at most 15 times per second per room. Version 1 runs as a single API instance.

## 9. Frontend state

- The store holds `confirmed` (normalized: columns by id, cards by id, ordered id lists) plus `lastSeq`, a `pending` list of local ops, and an `ephemeral` slice for presence.
- The visible state is always derived: `view = pending.reduce(applyOp, confirmed)`. Optimistic ops use a provisional position computed locally from the intent. Confirmed ops use the position resolved by the server.
- When a committed op arrives: apply it to `confirmed`, drop it from `pending` if its `opId` matches, and re-derive. When a `reject` arrives: drop that op from `pending`, re-derive (the card visibly returns), and show the message from section 7.
- `applyOp` is a pure function in `shared` and is unit tested, including out-of-order delivery, duplicates, and rejected ops.
- Selectors are per column, and card components are memoized, so a remote move re-renders only the columns involved.

## 10. REST API

All routes except `/health`, `/auth/register`, and `/auth/login` require a bearer JWT.

| Method | Path | Description |
| --- | --- | --- |
| GET | /health | Liveness check |
| POST | /auth/register, /auth/login | Authentication |
| POST | /ws-ticket | Single-use WebSocket ticket |
| GET, POST | /boards | List own boards, create a board (creator becomes owner) |
| GET | /boards/:id | State and seq (members only) |
| PATCH, DELETE | /boards/:id | Rename, delete (owner only) |
| GET | /boards/:id/members | Members with roles and marker indexes |
| PATCH, DELETE | /boards/:id/members/:userId | Change role, remove member (owner only) |
| POST | /boards/:id/invites | Create an invite link (owner only) |
| DELETE | /boards/:id/invites/:inviteId | Revoke |
| POST | /invites/:token/accept | Join a board with the invite's role |
| GET | /boards/:id/activity | Paginated activity (derived from `ops`) |
| POST | /demo | Create a private demo board with seeded content |

Error format: `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`. Status codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found (including boards the user is not a member of), 409 conflict, 422 business rule, 429 rate limited.

## 11. Testing requirements

- Tests run against a real Postgres test database and real WebSocket clients, not mocks.
- Required scenarios:
  - **Permissions:** viewers cannot send ops; non-members cannot join a room or read a board; a role downgrade or removal takes effect on the next message and closes removed sockets.
  - **Idempotency:** the same `opId` sent 10 times in parallel produces one op and one `seq`.
  - **Ordering:** `seq` values per board are gapless and strictly increasing under concurrent writers.
  - **Conflicts:** two clients moving the same card at once converge to the same state; an edit on a deleted card is rejected; a description edit with a stale version gets `CONFLICT` with the latest value.
  - **Ordering keys:** many inserts into the same gap never produce equal positions; moving a card never changes other cards' rows.
  - **Reconnect:** a client that misses N ops catches up through `replay`; a client that is too far behind receives a `snapshot`; unacknowledged ops resent after reconnect apply once.
  - **Broadcast after commit:** a transaction that fails never produces a broadcast.
  - **Replay equals state:** replaying the `ops` table for a board reproduces `columns` and `cards` exactly.
  - **Convergence fuzz (the key test):** five simulated clients with real WebSocket connections issue about 300 random ops (creates, moves, edits, deletes, with deliberate collisions). After everything settles, every client's state must be deeply equal to every other client's, to the server snapshot, and to the replay of the `ops` table. Make it seedable, and run it over at least 20 seeds.
  - **Reducer unit tests:** out-of-order delivery is buffered, duplicates are ignored, a gap triggers resync, a rejected op is rolled back correctly, pending ops are rebased over remote ops.
- End to end (Playwright, two browser contexts): a move in one window appears in the other; going offline in one context and back online resyncs; a rejected move shows the message and rolls back; keyboard-only move works; axe finds no serious or critical violations on the board, the drawer, and the sign-in page.

## 12. Modules

Build in order. A module is done only when all of its checks pass.

### Module 0: Monorepo setup
Build: npm workspaces (`shared`, `api`, `web`), TypeScript strict, Hono, Docker Compose Postgres, Zod-validated env config, Vitest, ESLint, `/health`, global error handler with the standard shape, request-id logging, a migration runner.
Done when: `docker compose up` starts Postgres, the API and web app boot, `/health` returns 200, and `shared` is importable from both `api` and `web`.

### Module 1: Schema and shared contracts
Build: all migrations from section 6, `shared/limits.ts`, and Zod schemas for ops and WebSocket messages in `shared`.
Done when: migrations run twice cleanly, constraint tests reject invalid roles, duplicate `marker_index` on a board, and duplicate `op_id`, and every schema has accept and reject tests.

### Module 2: Authentication
Build: register and login with argon2 and JWT, auth middleware, `POST /ws-ticket` (single-use, 30-second expiry, stored hashed or in memory with expiry).
Done when: auth flows work, 401 without a token, tickets cannot be reused or used after expiry, and no secrets appear in logs.

### Module 3: Boards, membership, roles, invites
Build: board CRUD, member list, role change and removal (owner only), invite create, accept, and revoke. Invite tokens are random, stored as hashes, expire, and have a maximum number of uses. Joining assigns the lowest free `marker_index` and fails with 422 when the board already has 6 members.
Done when: roles are enforced on every route, a revoked, expired, or used-up invite fails, concurrent accepts never exceed `max_uses` or 6 members, and non-members get 404.

### Module 4: Board state and ordering
Build: `GET /boards/:id` returning the normalized state and `seq`, a small ordering utility around `fractional-indexing`, and `GET /boards/:id/activity`.
Done when: state is returned in the correct order, ordering utility tests cover insert at top, between, and at end, and keys stay bounded after 1,000 consecutive insertions at the same spot (add a rebalance routine if they grow past a documented length).

### Module 5: Op engine (no WebSocket yet)
Build: the service that applies ops per section 8: idempotency by `opId`, board-row locking and `seq` assignment, role checks, intent resolution, limits, conflict rules, writing to `ops`. Callable directly in tests.
Done when: all op types work through the service, the ordering, idempotency, conflict, and "replay equals state" tests pass, and 100 concurrent ops on one board produce a gapless `seq`.

### Module 6: WebSocket gateway
Build: ticket-authenticated connections, rooms, `hello` with `replay` or `snapshot`, op handling through the engine, `reject` messages, broadcast after commit in `seq` order, heartbeat, message size and rate limits, Zod validation of every message, removal handling.
Done when: the reconnect, broadcast-after-commit, and permission tests pass, malformed messages never crash the server, and oversized or too-frequent messages are refused.

### Module 7: Presence
Build: in-memory presence per room (online, editing, drag target), coalesced broadcast, cleanup on disconnect and heartbeat timeout.
Done when: joins, leaves, and silent disconnects update everyone's presence within 30 seconds, presence never writes to the database, and presence rate limits hold.

### Module 8: Convergence suite
Build: the seeded fuzz test and the remaining integration tests from section 11, with a script that runs 20 seeds and prints a summary.
Done when: all seeds pass, and the suite fails when you deliberately remove the board-row lock (do this once to prove the test is real). Save the output for the README.

### Module 9: Design system and app shell
Build: before coding, write a one-page design plan (tokens, type scale, wireframes for the board, drawer, and narrow-screen layout) and check it against section 7 and the "what to avoid" list. Then implement the design tokens as CSS custom properties, self-hosted fonts, the marker components (six shapes), buttons, inputs, the drawer and popover primitives, sign-in and register pages, a board list page, and the API and WebSocket client with the reconnect state machine and a connection banner.
Done when: a user can sign up, create a board, and see an empty board in the app shell at 360px, 768px, and 1280px widths, fonts load locally, focus rings are visible everywhere, and no screen looks like a template default (review it yourself in the browser).

### Module 10: Board state and rendering
Build: the store from section 9 with the pure `applyOp`, the optimistic layer, snapshot loading, live application of incoming ops, the activity rail, and board rendering of columns and cards without drag yet. Add and rename columns, add and edit cards through the drawer, and the description conflict flow.
Done when: two browsers show the same board live, every reducer unit test passes, a rejected op rolls back visibly, and a remote change re-renders only the columns involved (check with React Profiler).

### Module 11: Drag and drop
Build: drag with mouse, touch, and keyboard using dnd-kit, drop-slot indicators, optimistic move with rollback, the FLIP settle animation, the "Move to" menu, and screen reader announcements for moves.
Done when: a card moves between columns by mouse, touch, and keyboard; a rejected move snaps back with the message from section 7; the same card moved from two windows at once converges; and reduced motion disables the animation.

### Module 12: Live presence UI
Build: the member marker cluster, editing notches, the remote drag ghost and slot, the remote move highlight, and the demo teammate (a clearly labeled scripted bot that joins the demo board and occasionally moves cards, so a visitor alone can see live behavior).
Done when: two windows show each other's markers, editing, and drags live; the slot follows the teammate's target column and neighbor; presence clears within 30 seconds of closing a tab; and the demo teammate is clearly labeled as a bot.

### Module 13: Performance and accessibility
Build: virtualize columns above 50 cards, memoize and select carefully, and measure. Add live-region announcements for remote moves, full keyboard operation, and contrast checks.
Done when: a column with 500 cards drags at or above 55 fps on a mid-range laptop and applies a remote op in under 16ms (record before and after numbers with the browser profiler), axe reports no serious or critical issues, and every action is reachable by keyboard. If virtualization conflicts with drag, show a "Show more" control above 200 cards instead and document the choice.

### Module 14: Tests, deployment, README
Build: Playwright end-to-end tests from section 11, rate limiting on REST routes, API Dockerfile, managed Postgres, deployed API and frontend, seeded demo with the demo teammate, README, and a short screen recording of two windows.
Done when: a stranger can open the live link, click "Try the demo", and see cards move and a teammate marker without any setup, and the end-to-end suite passes.

## 13. README requirements

- Live link, a one-click demo, and a GIF or short video of two windows side by side
- Architecture diagram (Mermaid) and a sequence diagram of one op from drag to every client
- The protocol tables and a short write-up titled "How conflicts are resolved"
- A write-up titled "How reconnect and resync work"
- Convergence suite results (seeds run, ops per seed, pass count) and the performance numbers with the method used
- Accessibility notes: keyboard model, announcements, marker shapes plus color
- Design notes: the "color means who" idea and why
- Tradeoffs and limits stated plainly: single API instance, in-memory presence, pending ops are not kept across page reloads, six members per board

## 14. Upgrades for later

- Multiple API instances using Postgres `LISTEN/NOTIFY` (or Redis pub/sub) for room fan-out
- Pending ops persisted in IndexedDB for true offline editing
- Undo and redo built on inverse ops
- Comments, labels, due dates
- A comparison write-up of this design against CRDTs (for example Yjs)

## 15. Prompts

Kickoff prompt (paste once at the start of the project):

```
You are my senior full-stack engineer pair-programming with me on a project I will build step by step. I am a CS student building this for my portfolio to apply to startup internships, so the code must be industry-grade and I must understand every part of it.

Read SPEC.md in the repo root first. It is the source of truth: stack, 10 core rules, schema, protocol, design direction (section 7), and the module plan.

Working rules:
- Build ONE module at a time. Never start the next module or add features I did not ask for.
- For each module: (a) explain your plan and key design decisions in under 15 lines, (b) wait for my "go", (c) implement with tests, (d) run the tests, (e) summarize what was built and how I can verify it.
- Write code without comments. Use clear naming instead.
- For any UI work, follow section 7 exactly and avoid everything on its "what to avoid" list. Do not fall back to default component library styling.
- If anything in the spec is ambiguous, or you think a rule should change, ask me before deviating.
- After each module, explain in plain language the parts an interviewer would ask about.

Confirm you understand by summarizing the project, the 10 core rules, and the "color means who" design idea in your own words. Then wait for my first module instruction.
```

Per-module prompt (paste at the start of each session, one module per session):

```
Read SPEC.md. We are on MODULE [N]: [name].
Do exactly what section 12 describes for this module, and meet its "Done when" checks. Apply the relevant tests from section 11, and section 7 if this module has UI.
Explain your plan in under 15 lines and wait for my go. Do not touch code outside this module's scope unless a bug requires it, and tell me if so.
```

End-of-module check prompt:

```
Before we close this module:
1. Run the full test suite and show me the result.
2. List every file you created or changed.
3. Check that none of the 10 core rules in SPEC.md are violated by the code so far.
4. For UI work, list which parts of section 7 you followed and any place you deviated or used a default.
5. Explain, as if I am in an interview, how the key concept of this module works and why it was designed this way.
6. List anything left unfinished and any shortcut you took.
```

If the agent drifts:

```
Stop. Re-read SPEC.md, especially section 3 (core rules) and section 7 (design direction). Tell me which rule or instruction your last change violated, revert that change, and continue from the plan we agreed on.
```

Suggested thinking level per module: low or medium for 0, 1, 2, 3, 4, 7, 14; high for 5 (op engine), 6 (gateway), 8 (convergence suite), 10 (state and optimistic layer), 11 (drag and drop), 13 (performance); high for the design plan in 9 and 12, medium for the rest of those modules.

Things to verify yourself, because lighter models often get these wrong:
- Module 5: `seq` is assigned inside the same transaction as the state change, after locking the board row. The check-then-insert version passes simple tests and fails under concurrency.
- Module 6: the broadcast happens after commit, never inside the transaction.
- Module 8: break the lock on purpose and confirm the fuzz test fails, then restore it.
- Module 10: `applyOp` is pure (no clock, no randomness, no mutation), and confirmed ops use the server's position.
- Module 11: rejected moves roll back, and the keyboard and "Move to" paths work without a mouse.
- Module 13: look at an actual profiler recording with 500 cards, not just the agent's claim.
- UI modules: open the app at 360px, 768px, and 1280px, and compare what you see against section 7 before accepting. If it looks like a template, send the drift prompt.

Commit after each module passes its checks, for example `feat: op engine with seq locking`.
