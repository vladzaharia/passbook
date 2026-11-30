-- Web Push subscriptions of Staff devices (SD9). One per (scanner, staff). Endpoint and keys are envelope-sealed JSON.
CREATE TABLE scan_push_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  endpoint_enc TEXT NOT NULL,
  keys_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX scan_push_scanner_staff ON scan_push_subscriptions (scanner_id, staff_id);
CREATE INDEX scan_push_org ON scan_push_subscriptions (org_id, mode);
