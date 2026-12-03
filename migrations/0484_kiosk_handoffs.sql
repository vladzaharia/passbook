-- Kiosk handoff (kiosk-architecture.md K-D8): a walk-in's one-time link to their pass, shown as a QR on the kiosk.
-- Only the SHA-256 of the token is stored. Single use: `opened_at` is set by one conditional UPDATE.
CREATE TABLE scan_kiosk_handoffs (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  opened_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX scan_kiosk_handoffs_pass ON scan_kiosk_handoffs (pass_id);
CREATE INDEX scan_kiosk_handoffs_org ON scan_kiosk_handoffs (org_id);
CREATE INDEX scan_kiosk_handoffs_scanner ON scan_kiosk_handoffs (scanner_id, opened_at);

-- A handoff's pass and kiosk share its org and mode, and the scanner is a kiosk.
CREATE TRIGGER scan_kiosk_handoffs_tenant BEFORE INSERT ON scan_kiosk_handoffs
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
  OR NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'kiosk_handoff_tenant'); END;
CREATE TRIGGER scan_kiosk_handoffs_developer_no_live BEFORE INSERT ON scan_kiosk_handoffs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_kiosk_handoffs_tenant_update BEFORE UPDATE OF pass_id, scanner_id, org_id, mode ON scan_kiosk_handoffs
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
  OR NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'kiosk_handoff_tenant'); END;
CREATE TRIGGER scan_kiosk_handoffs_developer_no_live_update BEFORE UPDATE OF org_id, mode ON scan_kiosk_handoffs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
