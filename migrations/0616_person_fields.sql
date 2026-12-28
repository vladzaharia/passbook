-- One successful PATCH advances an account once, even when it changes several fields.
-- Only keyed digests and revision metadata survive in the retry receipt.
CREATE TABLE profile_writes (
  id TEXT NOT NULL PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  recovery_epoch INTEGER NOT NULL CHECK (recovery_epoch > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  key_digest TEXT NOT NULL CHECK (length(key_digest) = 32),
  request_digest TEXT NOT NULL CHECK (length(request_digest) = 32),
  created_at INTEGER NOT NULL,
  UNIQUE (person_id, key_digest),
  UNIQUE (person_id, revision),
  UNIQUE (id, person_id, revision)
);

CREATE TABLE person_fields (
  id TEXT NOT NULL PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  slot TEXT NOT NULL DEFAULT 'primary',
  created_at INTEGER NOT NULL,
  UNIQUE (person_id, field, slot),
  UNIQUE (id, person_id)
);
CREATE TRIGGER person_fields_fixed BEFORE UPDATE ON person_fields
BEGIN SELECT RAISE(ABORT, 'person field binding is immutable'); END;

-- The greatest revision is the head, including after an explicit removal.
CREATE TABLE person_field_versions (
  id TEXT NOT NULL PRIMARY KEY,
  person_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  write_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('set','remove')),
  assurance TEXT NOT NULL CHECK (assurance IN ('self','endpoint','verified')),
  created_at INTEGER NOT NULL,
  kek_version INTEGER NOT NULL CHECK (kek_version > 0),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  wrapped_dek BLOB NOT NULL CHECK (length(wrapped_dek) = 60),
  ciphertext BLOB NOT NULL,
  FOREIGN KEY (field_id, person_id) REFERENCES person_fields (id, person_id) ON DELETE CASCADE,
  FOREIGN KEY (write_id, person_id, revision) REFERENCES profile_writes (id, person_id, revision) ON DELETE CASCADE,
  UNIQUE (field_id, revision)
);
CREATE INDEX person_field_change ON person_field_versions (person_id, revision DESC, id);
CREATE INDEX person_field_write ON person_field_versions (write_id);

-- A history entry can only be rewrapped or resealed by the normal key maintenance flow.
CREATE TRIGGER person_field_versions_fixed BEFORE UPDATE ON person_field_versions
WHEN NEW.id IS NOT OLD.id OR NEW.person_id IS NOT OLD.person_id OR NEW.field_id IS NOT OLD.field_id
  OR NEW.revision IS NOT OLD.revision OR NEW.write_id IS NOT OLD.write_id
  OR NEW.operation IS NOT OLD.operation OR NEW.assurance IS NOT OLD.assurance
  OR NEW.created_at IS NOT OLD.created_at OR NEW.wrapped_dek IS OLD.wrapped_dek
  OR NOT (
    (NEW.kek_version > OLD.kek_version AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
    OR (NEW.kek_version >= OLD.kek_version AND NEW.iv IS NOT OLD.iv
        AND NEW.ciphertext IS NOT OLD.ciphertext AND EXISTS (
          SELECT 1 FROM key_reseal_marks m WHERE m.place = 'person_field_versions'
            AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext
        ))
  )
BEGIN SELECT RAISE(ABORT, 'person field version is immutable'); END;

CREATE TRIGGER profile_writes_fixed BEFORE UPDATE ON profile_writes
BEGIN SELECT RAISE(ABORT, 'profile write receipt is immutable'); END;
