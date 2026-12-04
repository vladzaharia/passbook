-- A change is history: a device's answer sets only the applied_* and refused_offline columns.
CREATE TRIGGER scanner_type_changes_history_fixed BEFORE UPDATE ON scanner_type_changes
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id
  OR NEW.from_type IS NOT OLD.from_type OR NEW.to_type IS NOT OLD.to_type
  OR NEW.epoch_before IS NOT OLD.epoch_before OR NEW.contact_before IS NOT OLD.contact_before
  OR NEW.at IS NOT OLD.at OR NEW.actor_user_id IS NOT OLD.actor_user_id
BEGIN SELECT RAISE(ABORT, 'scanner_type_change_history'); END;
