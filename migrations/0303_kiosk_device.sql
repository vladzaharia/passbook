-- Kiosk device (kiosk-architecture.md K8, K2): which path made a scan, and what each kiosk last reported.
-- `scans.via` is set by the kiosk's act only; every other scan keeps null. Counts by path read it.
ALTER TABLE scans ADD COLUMN via TEXT CHECK (via IS NULL OR via IN ('kiosk_scan', 'kiosk_find', 'kiosk_code', 'kiosk_walk_in', 'kiosk_group', 'kiosk_leave', 'kiosk_staff'));

-- One row per kiosk, upserted by its heartbeat. `nfc_reader` is the reader's status JSON; `ip_prefix` is the
-- caller's /24 or /64, which the admin form offers as the network lock.
CREATE TABLE scan_kiosk_status (
  scanner_id TEXT PRIMARY KEY REFERENCES scanners (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  screen TEXT NOT NULL CHECK (screen IN ('home', 'welcome', 'goodbye', 'choose', 'partial', 'see_desk', 'locked', 'paused', 'closed')),
  battery_pct INTEGER CHECK (battery_pct IS NULL OR battery_pct BETWEEN 0 AND 100),
  charging INTEGER CHECK (charging IS NULL OR charging IN (0, 1)),
  camera TEXT NOT NULL DEFAULT 'unknown' CHECK (camera IN ('unknown', 'available', 'unavailable')),
  nfc_reader TEXT CHECK (nfc_reader IS NULL OR json_valid(nfc_reader)),
  ip_prefix TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX scan_kiosk_status_org ON scan_kiosk_status (org_id, mode);

-- A status row belongs to its kiosk's org and mode, and to a kiosk only.
CREATE TRIGGER scan_kiosk_status_tenant BEFORE INSERT ON scan_kiosk_status
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
BEGIN SELECT RAISE(ABORT, 'kiosk_status_tenant'); END;
CREATE TRIGGER scan_kiosk_status_developer_no_live BEFORE INSERT ON scan_kiosk_status
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_kiosk_status_tenant_update BEFORE UPDATE OF scanner_id, org_id, mode ON scan_kiosk_status
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
BEGIN SELECT RAISE(ABORT, 'kiosk_status_tenant'); END;
CREATE TRIGGER scan_kiosk_status_developer_no_live_update BEFORE UPDATE OF org_id, mode ON scan_kiosk_status
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Counts by path read only the scans a kiosk made.
CREATE INDEX scans_kiosk_via ON scans (org_id, mode, scanner_id, at) WHERE via IS NOT NULL;
