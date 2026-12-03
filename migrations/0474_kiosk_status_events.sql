-- Once-per-transition marks for the kiosk's scanner.status_changed events. Each mark moves by a conditional
-- UPDATE, so a trigger fires one feed row per transition; the conditions are those of scanners_status_feed (0350).
ALTER TABLE scan_kiosk_status ADD COLUMN offline_at INTEGER;
ALTER TABLE scan_kiosk_status ADD COLUMN network_refused_at INTEGER;
ALTER TABLE scan_kiosk_status ADD COLUMN locked_at INTEGER;
-- The offline sweep reads the kiosks still online by last heartbeat.
CREATE INDEX scan_kiosk_status_online_at ON scan_kiosk_status (at) WHERE offline_at IS NULL;

CREATE TRIGGER kiosk_status_offline_feed AFTER UPDATE OF offline_at ON scan_kiosk_status
WHEN OLD.offline_at IS NULL AND NEW.offline_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', 'kiosk', 'status', 'offline'),
    NEW.offline_at
  FROM scanning_devices d JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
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
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', 'kiosk', 'status', 'online'),
    NEW.at
  FROM scanning_devices d JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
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
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', 'kiosk', 'status', 'lookup_locked'),
    NEW.locked_at
  FROM scanning_devices d JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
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
    json_object('scannerId', NEW.scanner_id, 'sessionId', d.session_id, 'deviceRole', 'kiosk', 'status', 'network_refused'),
    NEW.network_refused_at
  FROM scanning_devices d JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.scanner_id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;
