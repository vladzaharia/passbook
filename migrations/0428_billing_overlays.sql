-- Enterprise custom plans (C13a, AD7). One row per accepted overlay: the negotiated terms of one org, based on
-- the enterprise plan of a catalog version. Immutable once written; a renewal or a change is a new row, and the
-- one tied to the org's active subscription is the one in force. Written only by the accept (platform grant).
CREATE TABLE catalog_overlays (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  catalog_version INTEGER NOT NULL REFERENCES catalog_versions (version),
  base_plan TEXT NOT NULL CHECK (base_plan = 'enterprise'),
  interval TEXT NOT NULL CHECK (interval IN ('month', 'year')),
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  term_months INTEGER NOT NULL CHECK (term_months >= 1),
  net_days INTEGER NOT NULL CHECK (net_days >= 0),
  meters TEXT NOT NULL,
  included_addons TEXT NOT NULL,
  entitlement_values TEXT NOT NULL,
  contract TEXT NOT NULL,
  note TEXT,
  subscription_id TEXT NOT NULL REFERENCES billing_subscriptions (id),
  accepted_at INTEGER NOT NULL,
  accepted_by TEXT
);
CREATE INDEX catalog_overlays_org ON catalog_overlays (org_id, accepted_at);
CREATE INDEX catalog_overlays_version ON catalog_overlays (catalog_version);
CREATE UNIQUE INDEX catalog_overlays_subscription ON catalog_overlays (subscription_id);

CREATE TRIGGER catalog_overlays_immutable BEFORE UPDATE ON catalog_overlays
BEGIN SELECT RAISE(ABORT, 'accepted overlays are immutable'); END;
