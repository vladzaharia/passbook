-- Writing Basic NFC tags (NTAG21x, Type 4/5 NDEF) from the scanner and the API (design: native-apps NX9b).
-- A write row is one hold on one tag: a started row is the hold window, and the one open row per tag is
-- what makes a second writer busy. The tag's password (PWD || PACK, 6 bytes, 22 sealed) is made on the server and
-- sealed into the four standard envelope columns; it is a place of cron keys.rewrap (modules/keys/rewrap-tables.ts).
-- The row keeps it after the write, so a later rewrite of a password tag can be served.
-- A seal may be on a tag whenever an attempt reached start with lock 'password', even one that was aborted or
-- expired, so such a seal is never cleared while it may still be the tag's. Per tag the code keeps the seal of
-- the latest completed password write and of the (at most 3) newer attempts, and clears every older one: a
-- superseded or overflowed row therefore has NULL envelope columns and keeps its other fields. Only a row that
-- is no longer open may be cleared (write_keys_fixed otherwise).
-- Deterministic: no time and no random in this file.

-- What a written tag records: the keyed hash of the ref its NDEF URL carries, the chip, when, and the lock applied.
ALTER TABLE nfc_tags ADD COLUMN ref_hash TEXT CHECK (ref_hash IS NULL OR length(ref_hash) = 64);
ALTER TABLE nfc_tags ADD COLUMN chip TEXT;
ALTER TABLE nfc_tags ADD COLUMN written_at INTEGER;
ALTER TABLE nfc_tags ADD COLUMN lock TEXT NOT NULL DEFAULT 'none' CHECK (lock IN ('none', 'password', 'permanent'));
CREATE UNIQUE INDEX nfc_tags_ref_hash ON nfc_tags (org_id, mode, ref_hash) WHERE ref_hash IS NOT NULL;

CREATE TABLE nfc_tag_writes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  state TEXT NOT NULL CHECK (state IN ('started', 'completed', 'aborted', 'expired')),
  tier TEXT NOT NULL CHECK (tier IN ('secure', 'basic', 'link')),
  lock TEXT NOT NULL CHECK (lock IN ('none', 'password', 'permanent')),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('scanner', 'api_key', 'user')),
  -- `<type>:<id>`: only this actor continues the hold.
  actor_key TEXT NOT NULL,
  scanner_id TEXT,
  staff_id TEXT,
  -- The tag as `tagRef` makes it (HMAC of the UID): never the UID.
  tag_ref TEXT NOT NULL CHECK (length(tag_ref) = 64),
  hint TEXT NOT NULL CHECK (length(hint) = 4),
  -- The keyed hash of the ref the tag will carry (Basic only).
  ref_hash TEXT CHECK (ref_hash IS NULL OR length(ref_hash) = 64),
  chip TEXT,
  -- Null with a null scope for a write that targets no pass (a spare-tag batch from a Console job). Every start
  -- route names a pass and a scope.
  pass_id TEXT,
  scope TEXT CHECK (scope IN ('pass', 'user')),
  type_id TEXT,
  -- The Console job this write belongs to (a later package fills it; a job row has actor_type 'scanner').
  job_id TEXT,
  -- The lock the tag recorded when the write completed (it may be lower than the planned one); null until then.
  lock_applied TEXT CHECK (lock_applied IN ('none', 'password', 'permanent')),
  idem_key TEXT NOT NULL,
  kek_version INTEGER,
  iv BLOB,
  wrapped_dek BLOB,
  ciphertext BLOB,
  tag_id TEXT,
  binding_id TEXT,
  refusal TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((kek_version IS NULL AND iv IS NULL AND wrapped_dek IS NULL AND ciphertext IS NULL)
    OR (kek_version >= 1 AND length(iv) = 12 AND length(wrapped_dek) = 60 AND length(ciphertext) = 22)),
  -- A seal belongs to a password write; an open row has it, a finished one may have lost it (superseded).
  CHECK (kek_version IS NULL OR lock = 'password'),
  CHECK (state <> 'started' OR (lock = 'password') = (kek_version IS NOT NULL)),
  CHECK (state <> 'completed' OR tag_id IS NOT NULL),
  CHECK ((state = 'completed') = (lock_applied IS NOT NULL)),
  -- A write never reports more lock than it planned.
  CHECK (lock_applied IS NULL OR lock_applied = 'none' OR lock_applied = lock),
  CHECK ((pass_id IS NULL) = (scope IS NULL)),
  CHECK (expires_at > created_at)
);
-- One open row per tag: a second writer is busy.
CREATE UNIQUE INDEX nfc_tag_writes_open ON nfc_tag_writes (org_id, mode, tag_ref) WHERE state = 'started';
CREATE UNIQUE INDEX nfc_tag_writes_idem ON nfc_tag_writes (org_id, mode, actor_key, idem_key);
CREATE INDEX nfc_tag_writes_org ON nfc_tag_writes (org_id, mode, created_at);
CREATE INDEX nfc_tag_writes_tag ON nfc_tag_writes (org_id, mode, tag_ref, created_at);
CREATE INDEX nfc_tag_writes_expiry ON nfc_tag_writes (expires_at) WHERE state = 'started';

CREATE TRIGGER nfc_tag_writes_insert BEFORE INSERT ON nfc_tag_writes
BEGIN
  SELECT RAISE(ABORT, 'write_state') WHERE NEW.state <> 'started' OR NEW.tag_id IS NOT NULL OR NEW.binding_id IS NOT NULL
    OR NEW.refusal IS NOT NULL;
  -- Only the pass lookup is skipped for a write with no pass; every other check runs for every row.
  SELECT RAISE(ABORT, 'write_pass') WHERE NEW.pass_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode AND p.deleted_at IS NULL);
END;

-- Who and what never change. A state moves only started -> completed | aborted | expired, and a completed row
-- names a tag of its tenant and ref. The envelope moves only by a rewrap (a higher KEK version, same iv and ciphertext),
-- by a marked reseal (key_reseal_marks, 0351), or is cleared whole (all four columns NULL) on a row that is no longer open.
CREATE TRIGGER nfc_tag_writes_update BEFORE UPDATE ON nfc_tag_writes
BEGIN
  SELECT RAISE(ABORT, 'write_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.tier IS NOT OLD.tier OR NEW.lock IS NOT OLD.lock
    OR NEW.actor_type IS NOT OLD.actor_type OR NEW.actor_key IS NOT OLD.actor_key
    OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.tag_ref IS NOT OLD.tag_ref
    OR NEW.hint IS NOT OLD.hint OR NEW.ref_hash IS NOT OLD.ref_hash OR NEW.pass_id IS NOT OLD.pass_id
    OR NEW.scope IS NOT OLD.scope OR NEW.job_id IS NOT OLD.job_id OR NEW.idem_key IS NOT OLD.idem_key
    OR (OLD.lock_applied IS NOT NULL AND NEW.lock_applied IS NOT OLD.lock_applied)
    OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at;
  SELECT RAISE(ABORT, 'write_state') WHERE NEW.state IS NOT OLD.state
    AND NOT (OLD.state = 'started' AND NEW.state IN ('completed', 'aborted', 'expired'));
  SELECT RAISE(ABORT, 'write_state') WHERE OLD.state <> 'started' AND NEW.state IS NOT OLD.state;
  SELECT RAISE(ABORT, 'write_state') WHERE NEW.state = 'completed' AND NOT EXISTS (
    SELECT 1 FROM nfc_tags t WHERE t.id = NEW.tag_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode AND t.tag_ref = NEW.tag_ref);
  SELECT RAISE(ABORT, 'write_keys_fixed')
  WHERE NOT (OLD.kek_version IS NOT NULL AND OLD.state <> 'started' AND NEW.kek_version IS NULL AND NEW.iv IS NULL
      AND NEW.wrapped_dek IS NULL AND NEW.ciphertext IS NULL)
    AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
      AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
      AND EXISTS (SELECT 1 FROM key_reseal_marks m
        WHERE m.place = 'nfc_tag_writes' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))
    AND (NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
      OR (NEW.kek_version IS NOT OLD.kek_version AND (NEW.kek_version < OLD.kek_version OR NEW.wrapped_dek IS OLD.wrapped_dek))
      OR (NEW.kek_version IS OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek));
END;

-- A row is kept while it holds a tag's password. The org purge, or an org that is gone, may remove it.
CREATE TRIGGER nfc_tag_writes_no_delete BEFORE DELETE ON nfc_tag_writes
WHEN OLD.kek_version IS NOT NULL AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id)
  AND NOT EXISTS (SELECT 1 FROM authority_grants g WHERE g.purpose = 'platform.job.org.purge' AND g.target_id = OLD.org_id)
BEGIN SELECT RAISE(ABORT, 'write_keys_kept'); END;

-- Last, so it runs first: a Live row of a developer org is refused before any other check (see 0156).
CREATE TRIGGER nfc_tag_writes_developer_no_live BEFORE INSERT ON nfc_tag_writes
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
