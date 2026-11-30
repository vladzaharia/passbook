-- Web Push subscriptions of Staff devices (SD9). One per (scanner, staff). One envelope seals {endpoint, keys} (kek_version, iv, wrapped_dek, ciphertext: rewrapped by keys.rewrap).
CREATE TABLE scan_push_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  kek_version INTEGER NOT NULL CHECK (kek_version > 0),
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX scan_push_scanner_staff ON scan_push_subscriptions (scanner_id, staff_id);
CREATE INDEX scan_push_org ON scan_push_subscriptions (org_id, mode);
CREATE INDEX scan_push_staff ON scan_push_subscriptions (staff_id);
CREATE TRIGGER scan_push_subscriptions_developer_no_live BEFORE INSERT ON scan_push_subscriptions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
