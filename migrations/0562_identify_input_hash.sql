-- Look up: a keyed hash of the input a key was first used with, so a retry repeats it and another input is refused.
ALTER TABLE scan_identifies ADD COLUMN input_hash TEXT;
