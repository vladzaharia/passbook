-- Kiosk Find me (kiosk-architecture.md K3, K-D7): a keyed index of last name + phone tail and of email, and the
-- single-use handles a kiosk is sent in place of pass ids. Every table carries `org_id` and `mode`.
-- A key is a keyed digest (`kiosk-lookup.v1`), never the value; member numbers use `passes.lookup_hash`.

CREATE TABLE scan_kiosk_lookup_keys (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('name_phone', 'email')),
  key TEXT NOT NULL,
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  PRIMARY KEY (org_id, mode, kind, key, pass_id)
) WITHOUT ROWID;
CREATE INDEX scan_kiosk_lookup_keys_pass ON scan_kiosk_lookup_keys (pass_id);

-- A key carries its pass's org and mode.
CREATE TRIGGER scan_kiosk_lookup_keys_tenant BEFORE INSERT ON scan_kiosk_lookup_keys
WHEN NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'kiosk_lookup_key_tenant'); END;

CREATE TABLE scan_kiosk_handles (
  token_hash TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('find', 'leave', 'code', 'group', 'staff', 'admit')),
  help_request_id TEXT REFERENCES scan_help_requests (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX scan_kiosk_handles_scanner ON scan_kiosk_handles (scanner_id, expires_at);
CREATE INDEX scan_kiosk_handles_expiry ON scan_kiosk_handles (expires_at);
CREATE INDEX scan_kiosk_handles_pass ON scan_kiosk_handles (pass_id);
CREATE INDEX scan_kiosk_handles_org ON scan_kiosk_handles (org_id);
CREATE INDEX scan_kiosk_handles_help ON scan_kiosk_handles (help_request_id) WHERE help_request_id IS NOT NULL;

-- A handle carries its pass's org and mode, and its scanner's.
CREATE TRIGGER scan_kiosk_handles_tenant BEFORE INSERT ON scan_kiosk_handles
WHEN NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
  OR NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'kiosk_handle_tenant'); END;
