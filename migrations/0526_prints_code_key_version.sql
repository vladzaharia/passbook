-- The key root a print's code and refs were derived under. Every code made so far used root 1 (the print labels
-- are not rotatable labels, so they sit on EVIDENCE_ROOT); existing rows take 1 so each live code still verifies.
-- New prints store the current MAC root version.
ALTER TABLE pass_prints ADD COLUMN code_key_version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(code_key_version) = 'integer' AND code_key_version >= 1);

-- The version names the root the stored refs were made under; a change would show a different code than the refs hold.
CREATE TRIGGER pass_prints_key_version BEFORE UPDATE OF code_key_version ON pass_prints
WHEN NEW.code_key_version IS NOT OLD.code_key_version
BEGIN SELECT RAISE(ABORT, 'pass_print_key'); END;
