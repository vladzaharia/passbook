-- A change is born unanswered: only a device's later answer sets the applied_* and refused_offline columns.
CREATE TRIGGER scanner_type_changes_born_unanswered BEFORE INSERT ON scanner_type_changes
WHEN NEW.applied_at IS NOT NULL OR NEW.applied_ok IS NOT NULL OR NEW.applied_reason IS NOT NULL
  OR NEW.fallback IS NOT NULL OR NEW.refused_offline <> 0
BEGIN SELECT RAISE(ABORT, 'scanner_type_change_history'); END;
