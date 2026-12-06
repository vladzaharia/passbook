-- The camera a staff member starts with; NULL follows the device (managers: off, set in the session).
ALTER TABLE scan_staff ADD COLUMN camera_default TEXT CHECK (camera_default IN ('on', 'off'));
