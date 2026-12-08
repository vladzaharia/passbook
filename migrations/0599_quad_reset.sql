-- Reset QuadCodes for one org and mode: one row per run. The unique index lets one run be open per org and mode.
-- The newest run's id is the roster epoch: it feeds every device's offline QuadCode key.
-- `cursor` is the last pass id a page finished and `updated_at` the time it did, so a run that stopped can resume.

CREATE TABLE quad_resets (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  total INTEGER NOT NULL CHECK (total >= 0),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done >= 0),
  failed INTEGER NOT NULL DEFAULT 0 CHECK (failed >= 0),
  cursor TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX quad_resets_open ON quad_resets (org_id, mode) WHERE finished_at IS NULL;
CREATE INDEX quad_resets_org ON quad_resets (org_id, mode, started_at);

CREATE TRIGGER quad_resets_developer_no_live BEFORE INSERT ON quad_resets
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER quad_resets_fixed BEFORE UPDATE OF org_id, mode, started_at, total ON quad_resets
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.started_at IS NOT OLD.started_at OR NEW.total IS NOT OLD.total
BEGIN SELECT RAISE(ABORT, 'quad_resets keeps its org, mode, start and total'); END;

CREATE TRIGGER quad_resets_finished_fixed BEFORE UPDATE OF finished_at ON quad_resets
WHEN OLD.finished_at IS NOT NULL AND NEW.finished_at IS NOT OLD.finished_at
BEGIN SELECT RAISE(ABORT, 'a finished reset stays finished'); END;
