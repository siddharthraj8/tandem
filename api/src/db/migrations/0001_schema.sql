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
  position text COLLATE "C" NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE cards (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id),
  column_id uuid NOT NULL REFERENCES columns(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  position text COLLATE "C" NOT NULL,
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
