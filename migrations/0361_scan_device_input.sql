-- An admin's pin of a Staff device's Console input mode (T4): auto follows the signals, touch or keys fixes it.
-- Beside `surface`; read by the scanner in its workspace. Not an epoch column: it moves with the device's config revision.
ALTER TABLE scanning_devices ADD COLUMN input_mode TEXT NOT NULL DEFAULT 'auto' CHECK(input_mode IN ('auto','touch','keys'));
