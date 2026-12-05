-- What a staff binding was made with: the credential factor and the PIN kind ('personal', 'staff' or none).
-- Null on a binding that predates these columns.
ALTER TABLE scanners ADD COLUMN staff_factor TEXT;
ALTER TABLE scanners ADD COLUMN staff_pin_kind TEXT;
