-- Look up: the rolling channel a live read used, so the check-in made from it raises that channel's mark at the stored step.
ALTER TABLE scan_identifies ADD COLUMN rolling_channel TEXT CHECK (rolling_channel IN ('G', 'S', 'A', 'W'));
-- The seed the rolling read verified, so a re-seed or transfer before the check-in voids the origin.
ALTER TABLE scan_identifies ADD COLUMN rolling_handle_ref TEXT;
-- A scan queued offline from a Look up record: the device held the read, the ledger has no row to name.
ALTER TABLE scans ADD COLUMN identify_offline INTEGER NOT NULL DEFAULT 0;
