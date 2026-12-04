-- Catalog publish holds (D17-10): a publish that turns a gate on or up waits here for 24 h before it applies. Every
-- platform admin is mailed and any admin can cancel. A hold applies through the same publish write when it falls due.
CREATE TABLE catalog_publish_holds (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL REFERENCES catalog_versions (version),
  move_prices TEXT NOT NULL CHECK (move_prices IN ('none', 'next_period')),
  notice_days INTEGER NOT NULL CHECK (notice_days >= 0),
  raises TEXT NOT NULL,
  scheduled_for INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  cancelled_by TEXT,
  started_at INTEGER
);
CREATE INDEX catalog_publish_holds_version ON catalog_publish_holds (version, created_at);
CREATE UNIQUE INDEX catalog_publish_holds_one_open ON catalog_publish_holds ((1))
  WHERE cancelled_at IS NULL AND started_at IS NULL;
