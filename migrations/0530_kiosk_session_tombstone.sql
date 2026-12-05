-- The tombstone's created_by carve-out also holds every other column fixed.
DROP TRIGGER scanning_sessions_tombstone;
CREATE TRIGGER scanning_sessions_tombstone BEFORE UPDATE ON scanning_sessions
WHEN OLD.deleted_at IS NOT NULL
  AND NOT (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
    AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.created_by)
    AND NEW.org_id IS OLD.org_id AND NEW.mode IS OLD.mode AND NEW.name IS OLD.name
    AND NEW.status IS OLD.status AND NEW.accepts IS OLD.accepts AND NEW.settings IS OLD.settings
    AND NEW.time_zone IS OLD.time_zone AND NEW.updated_at IS OLD.updated_at
    AND NEW.config_epoch IS OLD.config_epoch AND NEW.setup_template_id IS OLD.setup_template_id
    AND NEW.hours IS OLD.hours AND NEW.hold IS OLD.hold AND NEW.hours_next_at IS OLD.hours_next_at
    AND NEW.remote_approvals IS OLD.remote_approvals AND NEW.archived_at IS OLD.archived_at
    AND NEW.deleted_at IS OLD.deleted_at)
BEGIN SELECT RAISE(ABORT, 'scanning session deleted'); END;

-- A withdrawn kiosk grant starts the 30 s help cooldown without rewriting who approved it and when.
ALTER TABLE scan_help_requests ADD COLUMN withdrawn_at INTEGER;
