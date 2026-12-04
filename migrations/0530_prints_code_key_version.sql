-- The key root a print's code and refs were derived under. Every code made so far used root 1 (the print labels
-- are not rotatable labels, so they sit on EVIDENCE_ROOT); existing rows take 1 so each live code still verifies.
-- New prints store the current MAC root version.
ALTER TABLE pass_prints ADD COLUMN code_key_version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(code_key_version) = 'integer' AND code_key_version >= 1);
