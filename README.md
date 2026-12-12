# Tandem

A real-time collaborative kanban board where up to 6 teammates can edit, reorder, and drag cards together without state drifting.

Live app: [tandem-psi-nine.vercel.app](https://tandem-psi-nine.vercel.app) (click **Try the demo** on the sign-in page to open a seeded board with `Maya (bot)`, a scripted teammate that edits and moves cards live; first request may take ~30–50s while the free API instance wakes up).

![Two windows side by side during a remote card drag](docs/two-window-demo.png)

Recording: [two-window-demo.webm](docs/two-window-demo.webm)

## Architecture

```mermaid
flowchart LR
  BrowserA["Browser A (React + BoardStore)"] <-->|"WS /ws + REST"| Api["Express API + WS Gateway"]
  BrowserB["Browser B (React + BoardStore)"] <-->|"WS /ws + REST"| Api
  Api -->|"Transactions + FOR UPDATE lock"| Pg["Postgres (users, boards, columns, cards, ops)"]
  Api -->|"Ephemeral room state"| Presence["In-memory PresenceManager"]
  Api -->|"Seeded demo room"| Bot["DemoBotManager"]
```

- `shared/`: Zod schemas, limits, fractional-indexing helpers, and the pure `applyCommittedOp` / `applyOptimisticOp` state transitions shared by API and client.
- `api/`: Express 5 REST routes, PostgreSQL migrations/op engine, single-use WebSocket ticket store, room broadcaster, and in-memory presence manager.
- `web/`: Vite + React 19 UI, custom `BoardStore` (`useSyncExternalStore`), `@dnd-kit` drag-and-drop, column virtualizer (`> 50` cards), and self-hosted fonts.

## Drag op lifecycle

```mermaid
sequenceDiagram
  participant A as Client A
  participant S as API Server
  participant DB as Postgres
  participant B as Client B

  A->>A: Apply optimistic move locally and enqueue pending op
  A->>S: WS op { opId, card.move }
  S->>DB: BEGIN, SELECT op_id, SELECT board FOR UPDATE, seq + 1
  DB-->>S: Updated card position and new seq
  S->>DB: INSERT INTO ops and COMMIT
  S-->>A: WS op { seq, opId, card.move }
  S-->>B: WS op { seq, opId, card.move }
  A->>A: Drop matching pending op and settle view on server position
  B->>B: Apply committed op to confirmed state and highlight card
```

## Protocol

WebSocket connections live at `/ws`. Clients request a single-use 30-second ticket from `POST /ws-ticket` with their bearer JWT, then connect to `/ws?ticket=...` so tokens never show up in WebSocket URLs or server access logs.

### WebSocket: client to server

| Type | Payload | Purpose |
| --- | --- | --- |
| `hello` | `{ boardId, lastSeq }` | Join a board room and ask for missed ops |
| `op` | `{ opId, op }` | Submit a board mutation |
| `presence` | `{ editingCardId?, drag? }` | Share open drawer or hover slot `{ cardId, columnId, afterCardId }` |
| `ping` | `{}` | Keepalive ping |

### WebSocket: server to client

| Type | Payload | Purpose |
| --- | --- | --- |
| `replay` | `{ ops[], seq }` | Ordered ops after `lastSeq` (up to 1,000 ops) |
| `snapshot` | `{ state, seq }` | Full board state when `lastSeq` is older than 1,000 ops or invalid |
| `op` | `{ seq, opId, actorId, op }` | Committed op broadcast to everyone in the room after commit |
| `reject` | `{ opId, code, message, latest? }` | Sender-only rejection (`FORBIDDEN`, `NOT_FOUND`, `COLUMN_NOT_EMPTY`, `CONFLICT`, `LIMIT_EXCEEDED`, `INVALID`) |
| `presence` | `{ members[] }` | Online flags, active drawer card, and drag hover targets |
| `member` | `{ userId, role \| removed }` | Role update, join, or removal event |
| `error` | `{ code, message }` | Validation, auth, or rate-limit error |
| `pong` | `{}` | Heartbeat reply |

### REST routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | App + Postgres readiness check |
| `POST` | `/auth/register`, `/auth/login` | Account registration and login |
| `POST` | `/ws-ticket` | Issue single-use 30s WebSocket ticket |
| `GET`, `POST` | `/boards` | List boards or create a new board |
| `GET`, `PATCH`, `DELETE` | `/boards/:id` | Read normalized snapshot + `seq`, rename, delete |
| `GET` | `/boards/:id/members` | List board members and marker indexes |
| `PATCH`, `DELETE` | `/boards/:id/members/:userId` | Change member role or remove member (owner only) |
| `POST` | `/boards/:id/invites` | Create hashed invite link (owner only) |
| `DELETE` | `/boards/:id/invites/:inviteId` | Revoke invite link (owner only) |
| `POST` | `/invites/:token/accept` | Join board using invite token |
| `GET` | `/boards/:id/activity` | Paginated history from `ops` |
| `POST` | `/demo` | Seed a private demo board with `Maya (bot)` |

## How conflicts are resolved

- **Total order on the board row**: Every op locks the `boards` row with `FOR UPDATE`, increments `seq`, writes the mutation + `ops` row in one transaction, and broadcasts only after commit.
- **Moves and titles**: Last writer wins by `seq`. Because every client applies ops in strict `seq` order through the same pure reducer (`shared/src/applyOp.ts`), concurrent moves converge to the same column order. If a move's `afterCardId` neighbor was deleted or moved to another column before the server ran, the card goes to the end of the target column instead of failing.
- **Descriptions**: `card.update` carries `baseDescVersion`. If someone saved a newer version first, the server refuses the write with `CONFLICT` plus the latest `description` and `descVersion`, and the drawer asks the user to choose **Keep mine** or **Use theirs**.
- **Deleted targets and retries**: Editing or moving a deleted card returns `NOT_FOUND`, and the client drops the pending optimistic op so the UI rolls back cleanly. Duplicate `opId`s return the saved result without applying twice.

## How reconnect and resync work

The client tracks `lastSeq` (highest contiguous committed `seq` applied) and a `pending` list of unacknowledged local ops. Visible UI state is `pending.reduce(applyOptimisticOp, confirmed)`.

When a socket drops (`offline` event, 30s silent timeout, or transport close), reconnect backs off exponentially with jitter (`500ms` to `10s`) and pings every `15s` while open. On reconnect the client sends `hello` with `lastSeq`:

1. If the gap is `<= 1,000` ops, the server sends `replay`; otherwise it sends a fresh `snapshot`.
2. Any live `op` arriving while `resyncing` is buffered by `seq` and flushed once the gap closes.
3. After catching up, remaining `pending` ops are resent with their original `opId`s so idempotency deduplicates anything the server already committed before the disconnect.

## Verification

### Convergence suite

Command: `npm run test:convergence` (`api/tests/scripts/runConvergence.ts` against Postgres + real WebSockets):

- Seeds run: `20 / 20` passed (`0` failures)
- Clients per seed: `5` concurrent WebSocket clients issuing `300` target random ops each (creates, moves, title/description updates, deletes, duplicate resends, reconnects)
- Totals across 20 seeds: `6,060` ops sent, `3,831` committed, `2,277` rejected, `88.18s` total runtime
- End state check on every seed: all 5 clients deep-equal each other, the REST snapshot, and a full replay of `ops`

### Performance benchmark (500-card column)

Measured in headless Chrome (`1280x800`) on a seeded board with `500` cards in `To do` and `6` in `In progress`. Drag FPS was sampled with `requestAnimationFrame` while dragging across columns; remote `card.move` latency was measured from WebSocket `message` arrival to `requestAnimationFrame` commit plus synchronous handler duration and Chrome CDP Tracing (`Layout` + `UpdateLayoutTree`):

| Metric | Before (Vite dev, unvirtualized) | After (Production `vite preview`, virtualized `> 50`) |
| --- | --- | --- |
| Mounted DOM cards | `506` | `18` |
| Drag frame rate (`avg`) | `24.7 fps` (`p95`: `216.5 ms`) | `56.5 fps` (`p95`: `17.1 ms`) |
| Remote `card.move` WS to `rAF` (`median`) | `204.5 ms` (`max`: `324.7 ms`) | `14.2 ms` (`max`: `15.9 ms`) |
| Synchronous WS op apply handler (`median`) | — | `1.1 ms` (`max`: `3.6 ms`) |
| 5-op Chrome `Layout` + `Style` trace total | `151.08 ms` + `101.27 ms` | `6.34 ms` + `7.21 ms` |

Virtualization in `ColumnView` (`web/src/lib/columnVirtualizer.ts`) worked cleanly alongside `@dnd-kit` drag-and-drop by keeping out-of-window dragged nodes pinned cleanly and keeping column body drop zones active, so a "Show more" fallback was not needed.

## Accessibility and design notes

- **Color means who, never what**: Mist (`#E9EDF0`), Channel (`#DDE3E8`), Sheet (`#FCFDFD`), Ink (`#1E2A44`), Slate (`#4F5E73`), and Edge (`#C5CED7`) keep boards, columns, and cards neutral. Collaborators each get a `marker_index` (`0..5`) pairing color with a distinct SVG shape (circle, square, triangle, diamond, plus, hexagon) and display name so status never relies on color alone.
- **Motion with restraint**: Resting cards have flat 1px borders and no shadow; drop shadows mean a card is being dragged (`DragOverlay` or teammate drag ghost). Local settles use a `180ms` FLIP transform, remote moves fade over `1.2s`, and `prefers-reduced-motion: reduce` disables transitions and fades.
- **Keyboard and screen readers**: Every action works without a mouse (`Space`/`Enter` + arrow keys to reorder cards and columns via `@dnd-kit`, `Move to` popovers with focus entry and `Tab` wrapping, focus-trapped drawers with `Escape` close). Both local and remote card/column moves announce column and position in a `role="status"` live region (`BoardAnnouncer`). `@axe-core/playwright` reported `0` serious or critical violations across sign-in, register, board list, 500-card board, popovers, drawers, and `360px` mobile view.

## Tradeoffs and limits

- Single API instance: room broadcasts and `PresenceManager` run in memory on one server process (no Redis or Postgres `LISTEN/NOTIFY` fan-out).
- In-memory presence: active viewers, editing notches, and remote hover slots reset on server restart and are never written to Postgres.
- Volatile local queue: pending unacknowledged ops stay in browser memory during temporary disconnects and are not saved across full page reloads.
- Fixed board caps (`shared/src/limits.ts`): max `6` members per board, `12` columns per board, `500` cards per column, `2,000` cards per board, `16 KB` per WebSocket frame.

## Running locally

Prerequisites: Node 20+, Docker Desktop (or Postgres 16).

```bash
docker compose up -d
cp .env.example .env
npm ci
npm run build
npm run migrate
npm run dev:api
npm run dev:web
```

Tests and checks:

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run test:convergence
```

## Deploying (Neon + Render + Vercel)

1. **Neon (Postgres)**: Create a project and copy its Postgres connection string (`?sslmode=require`). Either direct or pooled Neon URLs work (`createDbClient` automatically disables prepared statements for `-pooler` URLs).
2. **Render (API)**: Connect this repository as a Blueprint (`render.yaml`) or Docker Web Service using `api/Dockerfile` (`Docker Context: .`). Set `DATABASE_URL` to your Neon string, let Render generate `JWT_SECRET`, and set `CORS_ORIGIN` once your Vercel URL is created (with `RUN_MIGRATIONS=true`, migrations run automatically on startup).
3. **Vercel (Frontend)**: Import this repository with Root Directory left as `.` (`vercel.json` builds `@tandem/shared` then `web/dist` and handles SPA rewrites). Set `VITE_API_BASE_URL` to your Render API URL (for example `https://tandem-api.onrender.com`) and redeploy.
4. **Connect CORS**: Update `CORS_ORIGIN` on Render to your exact Vercel URL (`https://your-app.vercel.app`) so browser REST and WebSocket origins match.
