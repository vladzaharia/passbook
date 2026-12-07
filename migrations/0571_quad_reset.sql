-- Reset QuadCodes for one org and mode: one row per run. The unique index lets one run be open per org and mode.
-- The count of an org-mode's rows is its roster epoch: it feeds every device's offline QuadCode key.

CREATE TABLE quad_resets (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  total INTEGER NOT NULL CHECK (total >= 0),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done >= 0)
);
CREATE UNIQUE INDEX quad_resets_open ON quad_resets (org_id, mode) WHERE finished_at IS NULL;
CREATE INDEX quad_resets_org ON quad_resets (org_id, mode, started_at);
