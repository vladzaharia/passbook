-- Why a scanner was revoked, when the device should hear it: 'unpaired' from a kiosk's own Unpair.
ALTER TABLE scanners ADD COLUMN revoked_reason TEXT;
