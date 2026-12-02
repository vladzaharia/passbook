-- input_mode shapes the door path, so a change moves scanners.config_epoch like the other device columns.
DROP TRIGGER IF EXISTS scanning_devices_config_update;
CREATE TRIGGER scanning_devices_config_update AFTER UPDATE OF scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, admin_user_id, device_key, input_mode ON scanning_devices
WHEN NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.surface IS NOT OLD.surface OR NEW.effective_surface IS NOT OLD.effective_surface OR NEW.overrides IS NOT OLD.overrides OR NEW.admin_user_id IS NOT OLD.admin_user_id OR NEW.device_key IS NOT OLD.device_key OR NEW.input_mode IS NOT OLD.input_mode
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id IN (NEW.scanner_id, OLD.scanner_id); END;
