-- Bulk runs gain the `unvoid` action: rebuild pass_bulk_runs with the wider action CHECK. Every row is copied; the
-- two indexes and the developer-org trigger of 0184 are recreated after the rename.
CREATE TABLE pass_bulk_runs_new (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  action TEXT NOT NULL CHECK (action IN ('void', 'unvoid', 'send_email', 'remove')),
  message TEXT,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'done', 'stopped', 'failed')),
  total INTEGER NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  skipped_by TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(skipped_by)),
  starter TEXT NOT NULL CHECK (json_valid(starter)),
  stop_requested INTEGER NOT NULL DEFAULT 0 CHECK (stop_requested IN (0, 1)),
  code TEXT,
  created_at INTEGER NOT NULL,
  moved_at INTEGER NOT NULL,
  finished_at INTEGER
);
INSERT INTO pass_bulk_runs_new (id, org_id, mode, action, message, state, total, cursor, done, skipped, skipped_by,
  starter, stop_requested, code, created_at, moved_at, finished_at)
SELECT id, org_id, mode, action, message, state, total, cursor, done, skipped, skipped_by,
  starter, stop_requested, code, created_at, moved_at, finished_at
FROM pass_bulk_runs;
DROP TABLE pass_bulk_runs;
ALTER TABLE pass_bulk_runs_new RENAME TO pass_bulk_runs;
CREATE INDEX pass_bulk_runs_state ON pass_bulk_runs (state, moved_at);
CREATE INDEX pass_bulk_runs_org ON pass_bulk_runs (org_id, created_at DESC);

-- A developer org holds no Live row, whoever writes it (0156).
CREATE TRIGGER pass_bulk_runs_developer_no_live BEFORE INSERT ON pass_bulk_runs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
