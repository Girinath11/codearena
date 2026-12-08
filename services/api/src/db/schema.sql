-- CodeArena database schema. Safe to run many times.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS colleges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'candidate' CHECK (role IN ('candidate','interviewer','coordinator','admin')),
  college_id     UUID REFERENCES colleges(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS problems (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  difficulty    TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
  statement     TEXT NOT NULL,
  tags          TEXT[] NOT NULL DEFAULT '{}',
  starter_code  JSONB NOT NULL DEFAULT '{}'::jsonb,
  hints         TEXT[] NOT NULL DEFAULT '{}',
  optimal       TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_cases (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  problem_id       UUID NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  input            TEXT NOT NULL,
  expected_output  TEXT NOT NULL,
  is_hidden        BOOLEAN NOT NULL DEFAULT false,
  position         INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS test_cases_problem_idx ON test_cases(problem_id, position);

CREATE TABLE IF NOT EXISTS rooms (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  problem_id  UUID NOT NULL REFERENCES problems(id),
  host_id     UUID NOT NULL REFERENCES users(id),
  mode        TEXT NOT NULL CHECK (mode IN ('ai','peer')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  hints_used  INT NOT NULL DEFAULT 0,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rooms_host_idx ON rooms(host_id, started_at DESC);

CREATE TABLE IF NOT EXISTS room_members (
  room_id    UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id),
  role       TEXT NOT NULL CHECK (role IN ('candidate','interviewer')),
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id),
  kind         TEXT NOT NULL CHECK (kind IN ('run','submit')),
  language     TEXT NOT NULL,
  code         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued',
  passed       INT NOT NULL DEFAULT 0,
  total        INT NOT NULL DEFAULT 0,
  runtime_ms   INT,
  results      JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS submissions_room_idx ON submissions(room_id, created_at);

CREATE TABLE IF NOT EXISTS messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES users(id),
  sender      TEXT NOT NULL CHECK (sender IN ('candidate','ai','interviewer','system')),
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_room_idx ON messages(room_id, created_at);

-- Append-only log of editor and room activity, used for replay and analytics.
CREATE TABLE IF NOT EXISTS events (
  id        BIGSERIAL PRIMARY KEY,
  room_id   UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id   UUID REFERENCES users(id),
  type      TEXT NOT NULL,
  payload   JSONB NOT NULL DEFAULT '{}'::jsonb,
  ts        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_room_idx ON events(room_id, id);

CREATE TABLE IF NOT EXISTS scorecards (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        UUID NOT NULL UNIQUE REFERENCES rooms(id) ON DELETE CASCADE,
  correctness    INT NOT NULL,
  complexity     INT NOT NULL,
  code_quality   INT NOT NULL,
  communication  INT NOT NULL,
  hints_used     INT NOT NULL,
  overall        INT NOT NULL,
  summary        TEXT NOT NULL,
  strengths      TEXT[] NOT NULL DEFAULT '{}',
  improvements   TEXT[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Added for the AI models: measured complexity and integrity report per scorecard,
-- and stuck-detector telemetry for retraining.
ALTER TABLE scorecards ADD COLUMN IF NOT EXISTS analysis JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE IF NOT EXISTS telemetry (
  id          BIGSERIAL PRIMARY KEY,
  room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  features    JSONB NOT NULL,
  probability REAL,
  nudged      BOOLEAN NOT NULL DEFAULT false,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telemetry_room_idx ON telemetry(room_id, id);

-- Quick Fire arcade rounds (gamified learning).
CREATE TABLE IF NOT EXISTS quickfire_scores (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game        TEXT NOT NULL,
  score       INT NOT NULL,
  correct     INT NOT NULL,
  total       INT NOT NULL,
  best_combo  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quickfire_user_idx ON quickfire_scores(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quickfire_time_idx ON quickfire_scores(created_at DESC);

-- Shared editor documents (Yjs state), so the code survives restarts.
CREATE TABLE IF NOT EXISTS yjs_docs (
  room_id     UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  state       BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
