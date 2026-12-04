-- Catalog publish runs (C4b): one row per publish or retire of a catalog version. The job `catalog.publish_move`
-- walks the version's plans in order, one preset per call, and keeps its place here so a failed run resumes where it
-- stopped. Platform-written only; a version is retired when a retire run exists for it.
CREATE TABLE catalog_publish_runs (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL REFERENCES catalog_versions (version),
  kind TEXT NOT NULL CHECK (kind IN ('publish', 'retire')),
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  move_prices TEXT NOT NULL CHECK (move_prices IN ('none', 'next_period')),
  notice_days INTEGER NOT NULL CHECK (notice_days >= 0),
  presets_total INTEGER NOT NULL,
  presets_done INTEGER NOT NULL DEFAULT 0,
  current_preset TEXT,
  orgs_moved INTEGER NOT NULL DEFAULT 0,
  notices INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  started_by TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX catalog_publish_runs_version ON catalog_publish_runs (version, started_at);
CREATE UNIQUE INDEX catalog_publish_runs_one_running ON catalog_publish_runs ((1)) WHERE status = 'running';
