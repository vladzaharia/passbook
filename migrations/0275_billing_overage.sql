-- The overage cap (AD9, 12-autoup.md rule 5): one row per org with the custom cap and the alert preference, and the
-- last hourly recompute's figures for the period it measured. `paused` mirrors the `passes.issuePaused` grant the
-- projection writes from it. A null `cap_minor` is the catalog default (the next plan's price).
CREATE TABLE billing_overage (
  org_id TEXT PRIMARY KEY REFERENCES orgs (id) ON DELETE CASCADE,
  cap_minor INTEGER CHECK (cap_minor IS NULL OR cap_minor >= 0),
  alerts INTEGER NOT NULL DEFAULT 1 CHECK (alerts IN (0, 1)),
  period_start INTEGER NOT NULL DEFAULT 0,
  period_end INTEGER NOT NULL DEFAULT 0,
  extras_minor INTEGER NOT NULL DEFAULT 0 CHECK (extras_minor >= 0),
  effective_cap_minor INTEGER CHECK (effective_cap_minor IS NULL OR effective_cap_minor >= 0),
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  computed_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX billing_overage_due ON billing_overage (computed_at);

-- Each alert is sent once per period: the insert is the claim.
CREATE TABLE billing_overage_alerts (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL,
  threshold INTEGER NOT NULL CHECK (threshold IN (50, 80, 100)),
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, period_start, threshold)
) WITHOUT ROWID;
