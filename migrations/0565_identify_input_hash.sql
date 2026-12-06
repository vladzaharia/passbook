-- Look up: a keyed hash of the input a key was first used with, so a retry repeats it and another input is refused.
-- A key is scoped by org and mode as well as actor: the unique constraint moves to (org_id, mode, actor_key, idempotency_key).
-- The key is nullable: a row past the idempotency window releases its key (NULLs are distinct) and stays as history.
CREATE TABLE scan_identifies_new (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT,
  actor_key TEXT NOT NULL,
  staff_id TEXT,
  api_key_id TEXT,
  user_id TEXT,
  pass_id TEXT REFERENCES passes (id) ON DELETE CASCADE,
  template_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('identified', 'not_found', 'refused')),
  reason TEXT,
  method TEXT,
  via TEXT NOT NULL CHECK (via IN ('scan', 'lookup', 'help')),
  rolling_step INTEGER,
  notes_shown INTEGER NOT NULL DEFAULT 0,
  recent_shown INTEGER NOT NULL DEFAULT 0,
  used_scan_id TEXT,
  idempotency_key TEXT,
  at INTEGER NOT NULL,
  input_hash TEXT,
  UNIQUE (org_id, mode, actor_key, idempotency_key)
);
INSERT INTO scan_identifies_new (id, org_id, mode, scanner_id, actor_key, staff_id, api_key_id, user_id, pass_id, template_id, outcome, reason, method, via, rolling_step, notes_shown, recent_shown, used_scan_id, idempotency_key, at)
  SELECT id, org_id, mode, scanner_id, actor_key, staff_id, api_key_id, user_id, pass_id, template_id, outcome, reason, method, via, rolling_step, notes_shown, recent_shown, used_scan_id, idempotency_key, at FROM scan_identifies;
DROP TABLE scan_identifies;
ALTER TABLE scan_identifies_new RENAME TO scan_identifies;
CREATE INDEX scan_identifies_org_at ON scan_identifies (org_id, mode, at DESC);
CREATE INDEX scan_identifies_actor ON scan_identifies (actor_key, at DESC);
CREATE INDEX scan_identifies_pass ON scan_identifies (pass_id) WHERE pass_id IS NOT NULL;
CREATE TRIGGER scan_identifies_developer_no_live BEFORE INSERT ON scan_identifies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
