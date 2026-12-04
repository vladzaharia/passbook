-- Device type switches (admin changes a paired device's type in place). The row is the history and the
-- single write that carries the switch's side effects: they run in the same transaction through the
-- AFTER INSERT trigger, so no switch can half-apply.
CREATE TABLE scanner_type_changes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  from_type TEXT NOT NULL CHECK (from_type IN ('scanner', 'operator', 'customer', 'kiosk', 'monitor')),
  to_type TEXT NOT NULL CHECK (to_type IN ('scanner', 'operator', 'customer', 'kiosk', 'monitor')),
  epoch_before INTEGER NOT NULL,
  contact_before INTEGER,
  at INTEGER NOT NULL,
  actor_user_id TEXT,
  applied_at INTEGER,
  applied_ok INTEGER CHECK (applied_ok IS NULL OR applied_ok IN (0, 1)),
  applied_reason TEXT,
  fallback TEXT,
  refused_offline INTEGER NOT NULL DEFAULT 0,
  CHECK (from_type <> to_type)
);
CREATE INDEX scanner_type_changes_scanner ON scanner_type_changes (scanner_id, at);
CREATE INDEX scanner_type_changes_org ON scanner_type_changes (org_id, mode, at);

-- A change carries its scanner's org and mode, and its session's.
CREATE TRIGGER scanner_type_changes_tenant BEFORE INSERT ON scanner_type_changes
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode)
  OR NOT EXISTS (SELECT 1 FROM scanning_devices d WHERE d.scanner_id = NEW.scanner_id AND d.session_id = NEW.session_id AND d.org_id = NEW.org_id AND d.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'scanner_type_change_tenant'); END;

-- Last, so it runs first: a Live row of a developer org is refused before any other check (see 0156).
CREATE TRIGGER scanner_type_changes_developer_no_live BEFORE INSERT ON scanner_type_changes
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Side effects of a switch. The device's own open help is cancelled by the admin; help it had claimed
-- for others goes back to the queue and its push subscriptions end when its staff class changes; kiosk
-- handles end at once.
CREATE TRIGGER scanner_type_changes_apply AFTER INSERT ON scanner_type_changes
BEGIN
  UPDATE scan_help_requests
  SET state = 'cancelled', resolved_by = 'admin', decided_at = NEW.at, version = version + 1
  WHERE requester_scanner_id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode
    AND state IN ('open', 'claimed', 'approved');
  UPDATE scan_help_requests
  SET state = 'open', claimed_by_staff_id = NULL, claimed_by_scanner_id = NULL, claimed_at = NULL, version = version + 1
  WHERE claimed_by_scanner_id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode AND state = 'claimed'
    AND (CASE WHEN NEW.from_type IN ('scanner', 'operator') THEN 'scan' ELSE NEW.from_type END)
      <> (CASE WHEN NEW.to_type IN ('scanner', 'operator') THEN 'scan' ELSE NEW.to_type END);
  DELETE FROM scan_push_subscriptions
  WHERE scanner_id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode
    AND (CASE WHEN NEW.from_type IN ('scanner', 'operator') THEN 'scan' ELSE NEW.from_type END)
      <> (CASE WHEN NEW.to_type IN ('scanner', 'operator') THEN 'scan' ELSE NEW.to_type END);
  UPDATE scan_kiosk_handles SET expires_at = NEW.at
  WHERE scanner_id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode
    AND used_at IS NULL AND expires_at > NEW.at;
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.scanner_id, 'scanner.type_changed',
    'scanner.type_changed', NULL,
    json_object('scannerId', NEW.scanner_id, 'sessionId', NEW.session_id, 'from', NEW.from_type, 'to', NEW.to_type),
    NEW.at
  FROM orgs o
  WHERE o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
    AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"');
END;
