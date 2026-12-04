-- Archive a scanning session: hidden from the default list and read-only. deleted_at is a tombstone (P2).
ALTER TABLE scanning_sessions ADD COLUMN archived_at INTEGER;
ALTER TABLE scanning_sessions ADD COLUMN deleted_at INTEGER;

CREATE INDEX scanning_sessions_archived ON scanning_sessions (org_id, mode, archived_at);

-- A tombstone takes no further UPDATE, and deleted_at is set once.
-- Deleting the user who created it only clears created_by (as scanning_sessions_fixed_columns allows).
CREATE TRIGGER scanning_sessions_tombstone BEFORE UPDATE ON scanning_sessions
WHEN OLD.deleted_at IS NOT NULL
  AND NOT (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
    AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.created_by))
BEGIN SELECT RAISE(ABORT, 'scanning session deleted'); END;

-- Archiving always ends the session first; an archived session keeps its status until it is restored.
CREATE TRIGGER scanning_sessions_archive_ended BEFORE UPDATE OF archived_at ON scanning_sessions
WHEN NEW.archived_at IS NOT NULL AND NEW.status <> 'ended'
BEGIN SELECT RAISE(ABORT, 'scanning session archived'); END;
CREATE TRIGGER scanning_sessions_archived_status BEFORE UPDATE OF status ON scanning_sessions
WHEN OLD.archived_at IS NOT NULL AND NEW.status IS NOT OLD.status
BEGIN SELECT RAISE(ABORT, 'scanning session archived'); END;

-- No device joins an archived or deleted session.
CREATE TRIGGER scanning_devices_session_archived BEFORE INSERT ON scanning_devices
WHEN EXISTS (SELECT 1 FROM scanning_sessions s WHERE s.id = NEW.session_id AND (s.archived_at IS NOT NULL OR s.deleted_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'scanning session archived'); END;

-- Archiving cancels the session's live help, as a device type switch does (0490).
CREATE TRIGGER scanning_sessions_archive_help AFTER UPDATE OF archived_at ON scanning_sessions
WHEN OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL
BEGIN
  UPDATE scan_help_requests
  SET state = 'cancelled', resolved_by = 'admin', decided_at = NEW.archived_at, version = version + 1
  WHERE session_id = NEW.id AND org_id = NEW.org_id AND mode = NEW.mode
    AND state IN ('open', 'claimed', 'approved');
END;

-- A revoked device on an archived session stays revoked (the credential restore paths).
CREATE TRIGGER scanners_restore_archived BEFORE UPDATE OF revoked_at ON scanners
WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL AND EXISTS (
  SELECT 1 FROM scanning_devices d JOIN scanning_sessions s ON s.id = d.session_id AND s.org_id = d.org_id
  WHERE d.scanner_id = OLD.id AND s.archived_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'scanning session archived'); END;
