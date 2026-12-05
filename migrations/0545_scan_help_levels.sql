-- BL17-P2: the level a networked approval needs, the level it was decided at, and who is coming.
ALTER TABLE scan_help_requests ADD COLUMN needs_level TEXT;
ALTER TABLE scan_help_requests ADD COLUMN decided_level TEXT;
ALTER TABLE scan_help_requests ADD COLUMN coming_staff_id TEXT;
ALTER TABLE scan_help_requests ADD COLUMN coming_name TEXT;
ALTER TABLE scan_help_requests ADD COLUMN extended_at INTEGER;

-- A release or a type change clears who is coming along with the claim (0490 recreated).
DROP TRIGGER scanner_type_changes_apply;
CREATE TRIGGER scanner_type_changes_apply AFTER INSERT ON scanner_type_changes
BEGIN
  UPDATE scan_help_requests
  SET state = 'cancelled', resolved_by = 'admin', decided_at = NEW.at, version = version + 1
  WHERE requester_scanner_id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode
    AND state IN ('open', 'claimed', 'approved');
  UPDATE scan_help_requests
  SET state = 'open', claimed_by_staff_id = NULL, claimed_by_scanner_id = NULL, claimed_at = NULL, coming_staff_id = NULL, coming_name = NULL, version = version + 1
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
