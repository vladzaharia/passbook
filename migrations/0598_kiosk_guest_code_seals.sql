-- A guest code is stored as a digest row (pass_guest_codes, for the kiosk lookup) and a sealed copy: one
-- AES-GCM envelope per pass holds the code. Adds only. The pass must belong to the org and mode the row names.

CREATE TABLE pass_guest_code_seals (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  code_digest TEXT NOT NULL,
  kek_version INTEGER NOT NULL CHECK (kek_version > 0),
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL
);
CREATE INDEX pass_guest_code_seals_org ON pass_guest_code_seals (org_id, mode);

CREATE TRIGGER pass_guest_code_seals_owner BEFORE INSERT ON pass_guest_code_seals
WHEN NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'guest_code_seal_pass_org'); END;

CREATE TRIGGER pass_guest_code_seals_fixed BEFORE UPDATE OF pass_id, org_id, mode ON pass_guest_code_seals
WHEN NEW.pass_id IS NOT OLD.pass_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
BEGIN SELECT RAISE(ABORT, 'pass_guest_code_seals identity is immutable'); END;

CREATE TRIGGER pass_guest_code_seals_developer_no_live BEFORE INSERT ON pass_guest_code_seals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
