-- Screens (customer, monitor) report on the kiosk's status row (D07-05): the tenant guards admit them, and the
-- four status-event triggers of 0489 read the scanner's own role instead of a fixed 'kiosk'.
DROP TRIGGER scan_kiosk_status_tenant;
CREATE TRIGGER scan_kiosk_status_tenant BEFORE INSERT ON scan_kiosk_status
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role IN ('kiosk', 'customer', 'monitor'))
BEGIN SELECT RAISE(ABORT, 'kiosk_status_tenant'); END;
DROP TRIGGER scan_kiosk_status_tenant_update;
CREATE TRIGGER scan_kiosk_status_tenant_update BEFORE UPDATE OF scanner_id, org_id, mode ON scan_kiosk_status
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role IN ('kiosk', 'customer', 'monitor'))
BEGIN SELECT RAISE(ABORT, 'kiosk_status_tenant'); END;
-- Recreated so they are again the newest triggers and fire before the tenant guards (0156, 0303).
DROP TRIGGER scan_kiosk_status_developer_no_live;
CREATE TRIGGER scan_kiosk_status_developer_no_live BEFORE INSERT ON scan_kiosk_status
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
DROP TRIGGER scan_kiosk_status_developer_no_live_update;
CREATE TRIGGER scan_kiosk_status_developer_no_live_update BEFORE UPDATE OF org_id, mode ON scan_kiosk_status
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

DROP TRIGGER kiosk_status_offline_feed;
DROP TRIGGER kiosk_status_online_feed;
DROP TRIGGER kiosk_status_locked_feed;
DROP TRIGGER kiosk_status_refused_feed;

CREATE TRIGGER kiosk_status_offline_feed AFTER UPDATE OF offline_at ON scan_kiosk_status
WHEN OLD.offline_at IS NULL AND NEW.offline_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', s.device_role, 'status', 'offline'),
    NEW.offline_at
  FROM scanning_devices d JOIN scanners s ON s.id = NEW.scanner_id JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.scanner_id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;

CREATE TRIGGER kiosk_status_online_feed AFTER UPDATE OF offline_at ON scan_kiosk_status
WHEN OLD.offline_at IS NOT NULL AND NEW.offline_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', s.device_role, 'status', 'online'),
    NEW.at
  FROM scanning_devices d JOIN scanners s ON s.id = NEW.scanner_id JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.scanner_id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;

CREATE TRIGGER kiosk_status_locked_feed AFTER UPDATE OF locked_at ON scan_kiosk_status
WHEN NEW.locked_at IS NOT NULL AND NEW.locked_at IS NOT OLD.locked_at
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', s.device_role, 'status', 'lookup_locked'),
    NEW.locked_at
  FROM scanning_devices d JOIN scanners s ON s.id = NEW.scanner_id JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.scanner_id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;

CREATE TRIGGER kiosk_status_refused_feed AFTER UPDATE OF network_refused_at ON scan_kiosk_status
WHEN NEW.network_refused_at IS NOT NULL AND NEW.network_refused_at IS NOT OLD.network_refused_at
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', s.device_role, 'status', 'network_refused'),
    NEW.network_refused_at
  FROM scanning_devices d JOIN scanners s ON s.id = NEW.scanner_id JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.scanner_id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;
