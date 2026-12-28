-- Keys and ciphertext are separate. Only the active account's encrypted portrait field
-- holds the key needed to decrypt its private R2 object.
CREATE TABLE person_media (
  id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  session_id_hash TEXT NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  state TEXT NOT NULL CHECK (state IN ('pending','writing','staged','current','history','superseded')),
  byte_length INTEGER CHECK (byte_length BETWEEN 1 AND 1400000),
  CHECK (state NOT IN ('staged','current','history') OR byte_length IS NOT NULL)
);
CREATE UNIQUE INDEX person_media_upload ON person_media(person_id)
  WHERE state IN ('pending','writing','staged');
CREATE UNIQUE INDEX person_media_current ON person_media(person_id) WHERE state = 'current';
CREATE INDEX person_media_expiry ON person_media(expires_at) WHERE state IN ('pending','writing','staged','superseded');
CREATE INDEX person_media_owner ON person_media(person_id,created_at DESC);

CREATE TABLE person_media_gc (
  object_key TEXT PRIMARY KEY NOT NULL,
  remove_after INTEGER NOT NULL
);
CREATE INDEX person_media_gc_due ON person_media_gc(remove_after);
CREATE TRIGGER person_media_gc_delete BEFORE DELETE ON person_media
BEGIN
  INSERT INTO person_media_gc(object_key,remove_after) VALUES(OLD.object_key,OLD.expires_at);
END;

CREATE TRIGGER person_media_begin BEFORE INSERT ON person_media
BEGIN
  SELECT RAISE(ABORT,'invalid portrait lease') WHERE NEW.state <> 'pending' OR NEW.byte_length IS NOT NULL;
  UPDATE person_media SET state = 'superseded' WHERE person_id = NEW.person_id
    AND state IN ('pending','writing','staged');
END;
CREATE TRIGGER person_media_transition BEFORE UPDATE ON person_media
WHEN NEW.id <> OLD.id OR NEW.object_key <> OLD.object_key OR NEW.person_id <> OLD.person_id
  OR NEW.session_id_hash <> OLD.session_id_hash OR NEW.recovery_epoch <> OLD.recovery_epoch
  OR NEW.profile_revision <> OLD.profile_revision OR NEW.expires_at <> OLD.expires_at OR NEW.created_at <> OLD.created_at
  OR (OLD.byte_length IS NOT NULL AND OLD.byte_length IS NOT NEW.byte_length)
  OR NOT ((OLD.state = 'pending' AND NEW.state = 'writing')
     OR (OLD.state = 'writing' AND NEW.state = 'staged')
     OR (OLD.state IN ('pending','writing','staged') AND NEW.state = 'superseded')
     OR (OLD.state = 'staged' AND NEW.state = 'current')
     OR (OLD.state = 'current' AND NEW.state = 'history'))
BEGIN SELECT RAISE(ABORT,'invalid portrait transition'); END;

-- A stale lease cannot advance the profile, write a receipt or replace a newer portrait.
CREATE TRIGGER person_media_activate AFTER INSERT ON person_field_versions
WHEN EXISTS (SELECT 1 FROM person_fields f WHERE f.id = NEW.field_id AND f.field = 'portrait')
BEGIN
  SELECT RAISE(ABORT,'portrait lease changed') WHERE NEW.assurance <> 'self' OR (
    NEW.operation = 'set' AND NOT EXISTS (
      SELECT 1 FROM person_media m JOIN profile_writes w ON w.id = NEW.write_id
      WHERE m.id = NEW.id AND m.person_id = NEW.person_id AND m.state = 'staged'
        AND m.recovery_epoch = w.recovery_epoch AND m.profile_revision + 1 = NEW.revision
        AND m.expires_at > NEW.created_at));
  UPDATE person_media SET state = 'history' WHERE person_id = NEW.person_id AND state = 'current';
  UPDATE person_media SET state = 'superseded' WHERE person_id = NEW.person_id
    AND state IN ('pending','writing','staged') AND id <> NEW.id;
  UPDATE person_media SET state = 'current' WHERE id = NEW.id AND NEW.operation = 'set';
END;
