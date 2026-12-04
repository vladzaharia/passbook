-- The staff auth epoch a binding was made under. A binding whose stored epoch differs from the
-- person's current scan_staff.auth_epoch has ended. Existing bindings carry 0, below every staff
-- epoch (those start at 1), so they end on their first request.
ALTER TABLE scanners ADD COLUMN staff_auth_epoch INTEGER NOT NULL DEFAULT 0;

-- A change that must end a person's sessions without changing their role, PIN or disabled flag
-- (a badge link or unlink) raises auth_bump; the epoch trigger moves auth_epoch with it. The grant
-- layer never names auth_epoch itself.
ALTER TABLE scan_staff ADD COLUMN auth_bump INTEGER NOT NULL DEFAULT 0;
DROP TRIGGER scan_staff_auth_epoch;
CREATE TRIGGER scan_staff_auth_epoch AFTER UPDATE OF role, pin_hash, pin_set_at, disabled_at, org_id, auth_bump ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND (NEW.role IS NOT OLD.role OR NEW.pin_hash IS NOT OLD.pin_hash OR NEW.pin_set_at IS NOT OLD.pin_set_at OR NEW.disabled_at IS NOT OLD.disabled_at OR NEW.org_id IS NOT OLD.org_id OR NEW.auth_bump IS NOT OLD.auth_bump)
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;
