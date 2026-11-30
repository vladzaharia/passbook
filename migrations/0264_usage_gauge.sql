-- The live-passes gauge (AD4, U5): how many passes were live on each local day, counted from the effective
-- ends of `pass_live_spans_effective`, so a late tidy-up job cannot inflate a day. A day is `final` once it
-- has ended and settled; today's row is provisional. Soft meters (pass_updates, scans, api_calls,
-- webhook_deliveries) are rolled up into `usage_daily` by the same job.
CREATE TABLE usage_gauge_daily (
  org_id TEXT NOT NULL,
  meter TEXT NOT NULL CHECK (meter IN ('live_passes')),
  local_day TEXT NOT NULL CHECK (local_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  value INTEGER NOT NULL CHECK (value >= 0),
  final INTEGER NOT NULL DEFAULT 0 CHECK (final IN (0, 1)),
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, meter, local_day)
) WITHOUT ROWID;

-- One row per org: when the gauge was last refreshed, and the lease a minute run takes before it works on the org.
CREATE TABLE usage_gauge_state (
  org_id TEXT PRIMARY KEY,
  refreshed_at INTEGER NOT NULL DEFAULT 0,
  claimed_until INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX usage_gauge_state_due ON usage_gauge_state (refreshed_at);
