-- Packs, add-ons and event passes (C8). A purchase keeps the preview total the customer accepted (the baseline of
-- the auto-approve check) and, for an add-on it required, the purchase that brought it. Event passes are one-off
-- boosts: one row per pass, one binding per template and per door day (an org-zone calendar date).
ALTER TABLE billing_purchases ADD COLUMN accepted_total_minor INTEGER;
ALTER TABLE billing_purchases ADD COLUMN required_by TEXT REFERENCES billing_purchases (id);
CREATE INDEX billing_purchases_required_by ON billing_purchases (required_by);

CREATE TABLE event_passes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  catalog_version INTEGER NOT NULL REFERENCES catalog_versions (version),
  size TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'ended')),
  on_sale_from INTEGER NOT NULL,
  starts_at INTEGER,
  ends_at INTEGER NOT NULL,
  fee_minor INTEGER NOT NULL CHECK (fee_minor >= 0),
  accepted_total_minor INTEGER NOT NULL CHECK (accepted_total_minor >= 0),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE
);
CREATE INDEX event_passes_org ON event_passes (org_id, status);
CREATE INDEX event_passes_catalog ON event_passes (catalog_version);

CREATE TABLE event_pass_bindings (
  event_pass_id TEXT NOT NULL REFERENCES event_passes (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('template', 'door_day')),
  ref TEXT NOT NULL,
  PRIMARY KEY (event_pass_id, kind, ref)
);
CREATE INDEX event_pass_bindings_org ON event_pass_bindings (org_id);
