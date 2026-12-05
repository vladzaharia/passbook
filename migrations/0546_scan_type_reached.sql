-- The first request a device makes after a type change. The device reports `applied_at` itself, so a device that
-- never reports left the drain window of a screen or kiosk open for the full day; this stamp is the server's own
-- clock on it. It rides on the scanner's existing last-seen write (throttled per device), so no request pays for it.
ALTER TABLE scanner_type_changes ADD COLUMN reached_at INTEGER;

CREATE TRIGGER scanner_type_changes_reached AFTER UPDATE OF last_seen_at ON scanners
WHEN NEW.last_seen_at IS NOT NULL AND NEW.last_seen_at IS NOT OLD.last_seen_at
BEGIN
  UPDATE scanner_type_changes SET reached_at = NEW.last_seen_at
  WHERE scanner_id = NEW.id AND reached_at IS NULL AND at <= NEW.last_seen_at;
END;

-- Stamped once, by the trigger above.
CREATE TRIGGER scanner_type_changes_reached_once BEFORE UPDATE ON scanner_type_changes
WHEN OLD.reached_at IS NOT NULL AND NEW.reached_at IS NOT OLD.reached_at
BEGIN SELECT RAISE(ABORT, 'scanner_type_change_history'); END;

-- Born unstamped.
CREATE TRIGGER scanner_type_changes_born_unreached BEFORE INSERT ON scanner_type_changes
WHEN NEW.reached_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'scanner_type_change_history'); END;
