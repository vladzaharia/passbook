-- Offline sync: who the door says made a queued read (the staff signed in when it was read, not when it synced),
-- and the roster hash of a scan code a New code rotated out, so a delta can take it off a door's list.
-- The claimed id is the device's word and is kept as a claim only; `act` still attributes by the live session.
ALTER TABLE scan_offline_reads ADD COLUMN claimed_staff_id TEXT;
ALTER TABLE scan_code_rotations ADD COLUMN old_roster_hash TEXT
  CHECK (old_roster_hash IS NULL OR (length(old_roster_hash) = 32 AND old_roster_hash NOT GLOB '*[^0-9a-f]*'));
CREATE INDEX scan_code_rotations_roster ON scan_code_rotations (rotated_at) WHERE old_roster_hash IS NOT NULL;
