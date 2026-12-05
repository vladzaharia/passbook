-- nfc_reader holds a Staff device's external reader settings (JSON, null = role default); reader_epoch moves when an admin forgets the paired reader.
ALTER TABLE scanning_devices ADD COLUMN nfc_reader TEXT CHECK (nfc_reader IS NULL OR json_valid(nfc_reader));
ALTER TABLE scanning_devices ADD COLUMN reader_epoch INTEGER NOT NULL DEFAULT 0 CHECK (reader_epoch >= 0);
DROP TRIGGER IF EXISTS scanning_devices_config_update;
CREATE TRIGGER scanning_devices_config_update AFTER UPDATE OF scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, admin_user_id, device_key, input_mode, nfc_reader, reader_epoch ON scanning_devices
WHEN NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.surface IS NOT OLD.surface OR NEW.effective_surface IS NOT OLD.effective_surface OR NEW.overrides IS NOT OLD.overrides OR NEW.admin_user_id IS NOT OLD.admin_user_id OR NEW.device_key IS NOT OLD.device_key OR NEW.input_mode IS NOT OLD.input_mode OR NEW.nfc_reader IS NOT OLD.nfc_reader OR NEW.reader_epoch IS NOT OLD.reader_epoch
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id IN (NEW.scanner_id, OLD.scanner_id); END;
