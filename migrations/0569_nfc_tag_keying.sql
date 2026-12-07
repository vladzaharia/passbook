-- Blank keying (BK-S1): a `key` tag job keys factory NTAG 424s through the page relay on one paired device.
-- 1. nfc_tag_jobs takes kind 'key' and names a keyset (a table rebuild: kind is a CHECK).
-- 2. nfc_tag_keysets.page_keying reserves a keyset for tags keyed through the page; set at create, never changed.
-- 3. nfc_tag_keying is the record of how each tag was keyed, and the gate's cap and bind record for a blank.
-- 4. nfc_tag_programs.transport names the relay transport a program started on.
-- Nothing in this file depends on time or random values.

CREATE TABLE nfc_tag_jobs_new (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('write', 'spares', 'rekey', 'key')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'done', 'cancelled', 'expired', 'failed')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  created_by_type TEXT NOT NULL CHECK (created_by_type IN ('user', 'api_key')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  creator_epoch TEXT NOT NULL,
  pass_id TEXT REFERENCES passes (id) ON DELETE CASCADE,
  tag_id TEXT,
  binding TEXT CHECK (binding IN ('pass', 'user')),
  lock TEXT NOT NULL DEFAULT 'none' CHECK (lock IN ('none', 'password', 'permanent')),
  target_count INTEGER NOT NULL CHECK (target_count BETWEEN 1 AND 50),
  done_count INTEGER NOT NULL DEFAULT 0 CHECK (done_count BETWEEN 0 AND 50 AND done_count <= target_count),
  take_over INTEGER NOT NULL DEFAULT 0 CHECK (take_over IN (0, 1)),
  created_at INTEGER NOT NULL,
  shown_at INTEGER,
  last_device_at INTEGER,
  ended_at INTEGER,
  ended_by TEXT CHECK (ended_by IN ('creator', 'device', 'system')),
  error_code TEXT,
  -- A key job names the keyset it keys on; no other kind does.
  keyset_id TEXT REFERENCES nfc_tag_keysets (id),
  CHECK ((state IN ('pending', 'active')) = (ended_at IS NULL)),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK (kind = 'write' OR kind = 'key' OR pass_id IS NULL),
  CHECK ((kind = 'write') = (pass_id IS NOT NULL) OR kind = 'key'),
  CHECK ((pass_id IS NULL) = (binding IS NULL)),
  CHECK ((kind = 'rekey') = (tag_id IS NOT NULL)),
  CHECK ((kind = 'key') = (keyset_id IS NOT NULL)),
  CHECK (kind IN ('spares', 'key') OR target_count = 1),
  CHECK (kind <> 'key' OR pass_id IS NULL OR target_count = 1),
  CHECK (kind NOT IN ('rekey', 'key') OR (lock = 'none' AND mode = 'live'))
);
INSERT INTO nfc_tag_jobs_new (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
    creator_epoch, pass_id, tag_id, binding, lock, target_count, done_count, take_over, created_at, shown_at,
    last_device_at, ended_at, ended_by, error_code)
  SELECT id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
    creator_epoch, pass_id, tag_id, binding, lock, target_count, done_count, take_over, created_at, shown_at,
    last_device_at, ended_at, ended_by, error_code FROM nfc_tag_jobs;
-- Triggers that name the table go first and come back after the rename (SQLite checks them on rename).
DROP TRIGGER nfc_tag_writes_job_insert;
DROP TRIGGER nfc_tag_programs_job_insert;
DROP TRIGGER nfc_tag_programs_update;
DROP TABLE nfc_tag_jobs;
ALTER TABLE nfc_tag_jobs_new RENAME TO nfc_tag_jobs;

CREATE TRIGGER nfc_tag_writes_job_insert BEFORE INSERT ON nfc_tag_writes
BEGIN
  SELECT RAISE(ABORT, 'write_job') WHERE NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode);
END;
CREATE TRIGGER nfc_tag_programs_job_insert BEFORE INSERT ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_job') WHERE NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode);
END;

CREATE UNIQUE INDEX nfc_tag_jobs_live ON nfc_tag_jobs (org_id, mode, scanner_id) WHERE state IN ('pending', 'active');
CREATE INDEX nfc_tag_jobs_org ON nfc_tag_jobs (org_id, mode, created_at);
CREATE INDEX nfc_tag_jobs_scanner ON nfc_tag_jobs (scanner_id);
CREATE INDEX nfc_tag_jobs_pass ON nfc_tag_jobs (pass_id) WHERE pass_id IS NOT NULL;
CREATE INDEX nfc_tag_jobs_ended ON nfc_tag_jobs (ended_at) WHERE ended_at IS NOT NULL;

CREATE TRIGGER nfc_tag_jobs_insert BEFORE INSERT ON nfc_tag_jobs
BEGIN
  SELECT RAISE(ABORT, 'job_state') WHERE NEW.state <> 'pending' OR NEW.done_count <> 0 OR NEW.shown_at IS NOT NULL
    OR NEW.last_device_at IS NOT NULL OR NEW.take_over <> 0;
  SELECT RAISE(ABORT, 'job_tenant') WHERE NOT EXISTS (
    SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode
      AND s.revoked_at IS NULL AND s.device_role = 'scan' AND s.kind = 'device');
  SELECT RAISE(ABORT, 'job_tenant') WHERE NEW.pass_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode AND p.deleted_at IS NULL);
  SELECT RAISE(ABORT, 'job_tenant') WHERE NEW.tag_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tags t WHERE t.id = NEW.tag_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode);
  -- A key job's keyset is the org's own, per tag, programmable and reserved for the page.
  SELECT RAISE(ABORT, 'job_keyset') WHERE NEW.keyset_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_keysets k WHERE k.id = NEW.keyset_id AND k.org_id = NEW.org_id AND k.mode = NEW.mode
      AND k.per_tag = 1 AND k.programmable = 1 AND k.page_keying = 1 AND k.disabled_at IS NULL);
END;

CREATE TRIGGER nfc_tag_jobs_developer_no_live BEFORE INSERT ON nfc_tag_jobs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER nfc_tag_jobs_update BEFORE UPDATE ON nfc_tag_jobs
BEGIN
  SELECT RAISE(ABORT, 'job_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.kind IS NOT OLD.kind OR NEW.scanner_id IS NOT OLD.scanner_id
    OR NEW.created_by_type IS NOT OLD.created_by_type OR NEW.created_by_id IS NOT OLD.created_by_id
    OR NEW.created_by_name IS NOT OLD.created_by_name OR NEW.creator_epoch IS NOT OLD.creator_epoch
    OR NEW.pass_id IS NOT OLD.pass_id OR NEW.tag_id IS NOT OLD.tag_id OR NEW.binding IS NOT OLD.binding
    OR NEW.lock IS NOT OLD.lock OR NEW.target_count IS NOT OLD.target_count OR NEW.created_at IS NOT OLD.created_at
    OR NEW.keyset_id IS NOT OLD.keyset_id
    OR (OLD.shown_at IS NOT NULL AND NEW.shown_at IS NOT OLD.shown_at);
  SELECT RAISE(ABORT, 'job_ended') WHERE OLD.state NOT IN ('pending', 'active');
  SELECT RAISE(ABORT, 'job_state') WHERE NEW.state IS NOT OLD.state AND OLD.state = 'active' AND NEW.state = 'pending';
  SELECT RAISE(ABORT, 'job_count') WHERE NEW.done_count < OLD.done_count;
  SELECT RAISE(ABORT, 'job_take_over') WHERE OLD.take_over = 1 AND NEW.take_over = 0 AND NEW.state IN ('pending', 'active');
END;

-- A keyset reserved for tags keyed through the page: set at create, never changed. Only a per-tag one.
ALTER TABLE nfc_tag_keysets ADD COLUMN page_keying INTEGER NOT NULL DEFAULT 0 CHECK (page_keying IN (0, 1));
CREATE TRIGGER nfc_tag_keysets_page_keying_insert BEFORE INSERT ON nfc_tag_keysets
BEGIN SELECT RAISE(ABORT, 'keyset_page_keying') WHERE NEW.page_keying = 1 AND NEW.per_tag = 0; END;
CREATE TRIGGER nfc_tag_keysets_page_keying_fixed BEFORE UPDATE OF page_keying ON nfc_tag_keysets
BEGIN SELECT RAISE(ABORT, 'keyset_fixed') WHERE NEW.page_keying IS NOT OLD.page_keying; END;

-- How a tag was keyed. A 'device' row is a blank keyed through the page by a key job: it is written at the gate (step 2,
-- 'started'), takes the auth1 challenge and the part-2 hash with the program (step 4), and is 'keyed' by the commit.
-- 'station' and 'supplier' rows are written 'keyed' by a station commit and a supplier import. The tag is named by tag_ref
-- (the HMAC of the UID), never the UID.
CREATE TABLE nfc_tag_keying (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  tag_ref TEXT NOT NULL CHECK (length(tag_ref) = 64),
  hint TEXT NOT NULL CHECK (length(hint) = 4 AND hint NOT GLOB '*[^0-9A-F]*' AND hint = upper(substr(tag_ref, 1, 4))),
  tag_id TEXT REFERENCES nfc_tags (id),
  via TEXT NOT NULL CHECK (via IN ('device', 'station', 'supplier')),
  scanner_id TEXT REFERENCES scanners (id),
  api_key_id TEXT,
  transport TEXT CHECK (transport IN ('builtin', 'usb', 'bluetooth')),
  job_id TEXT,
  creator_id TEXT,
  keyset_id TEXT REFERENCES nfc_tag_keysets (id),
  program_id TEXT,
  challenge TEXT CHECK (challenge IS NULL OR length(challenge) = 32),
  part2_sha256 TEXT CHECK (part2_sha256 IS NULL OR length(part2_sha256) = 64),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  status TEXT NOT NULL CHECK (status IN ('started', 'keyed', 'failed', 'replaced')),
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  keyed_at INTEGER,
  CHECK (via <> 'device' OR (scanner_id IS NOT NULL AND job_id IS NOT NULL AND creator_id IS NOT NULL
    AND transport IS NOT NULL AND keyset_id IS NOT NULL)),
  CHECK (via <> 'station' OR api_key_id IS NOT NULL),
  CHECK (via = 'device' OR status IN ('keyed', 'replaced')),
  CHECK ((status IN ('keyed', 'replaced')) = (keyed_at IS NOT NULL)),
  CHECK (status NOT IN ('keyed', 'replaced') OR tag_id IS NOT NULL),
  CHECK ((challenge IS NULL) = (part2_sha256 IS NULL))
);
CREATE INDEX nfc_tag_keying_cap ON nfc_tag_keying (org_id, scanner_id, started_at) WHERE via = 'device';
CREATE UNIQUE INDEX nfc_tag_keying_tag ON nfc_tag_keying (tag_id) WHERE status = 'keyed';
CREATE INDEX nfc_tag_keying_ref ON nfc_tag_keying (org_id, mode, tag_ref);
CREATE INDEX nfc_tag_keying_scanner ON nfc_tag_keying (org_id, mode, scanner_id) WHERE status = 'keyed';
CREATE INDEX nfc_tag_keying_job ON nfc_tag_keying (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX nfc_tag_jobs_keyset ON nfc_tag_jobs (keyset_id) WHERE keyset_id IS NOT NULL;
CREATE INDEX nfc_tag_keying_keyset ON nfc_tag_keying (keyset_id) WHERE keyset_id IS NOT NULL;
CREATE INDEX nfc_tag_keying_scanner_id ON nfc_tag_keying (scanner_id) WHERE scanner_id IS NOT NULL;

CREATE TRIGGER nfc_tag_keying_insert BEFORE INSERT ON nfc_tag_keying
BEGIN
  SELECT RAISE(ABORT, 'keying_state') WHERE NEW.via = 'device' AND (NEW.status <> 'started' OR NEW.attempts <> 0
    OR NEW.challenge IS NOT NULL OR NEW.program_id IS NOT NULL OR NEW.tag_id IS NOT NULL);
  SELECT RAISE(ABORT, 'keying_tenant') WHERE NEW.scanner_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode);
  SELECT RAISE(ABORT, 'keying_tenant') WHERE NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode
      AND j.kind = 'key' AND j.scanner_id IS NEW.scanner_id);
  SELECT RAISE(ABORT, 'keying_tenant') WHERE NEW.tag_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tags t WHERE t.id = NEW.tag_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode AND t.tag_ref = NEW.tag_ref);
END;
CREATE TRIGGER nfc_tag_keying_developer_no_live BEFORE INSERT ON nfc_tag_keying
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER nfc_tag_keying_update BEFORE UPDATE ON nfc_tag_keying
BEGIN
  SELECT RAISE(ABORT, 'keying_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.tag_ref IS NOT OLD.tag_ref OR NEW.hint IS NOT OLD.hint OR NEW.via IS NOT OLD.via
    OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.api_key_id IS NOT OLD.api_key_id OR NEW.transport IS NOT OLD.transport
    OR NEW.job_id IS NOT OLD.job_id OR NEW.creator_id IS NOT OLD.creator_id OR NEW.keyset_id IS NOT OLD.keyset_id
    OR NEW.started_at IS NOT OLD.started_at
    OR (OLD.program_id IS NOT NULL AND NEW.program_id IS NOT OLD.program_id)
    OR (OLD.tag_id IS NOT NULL AND NEW.tag_id IS NOT OLD.tag_id)
    OR (OLD.keyed_at IS NOT NULL AND NEW.keyed_at IS NOT OLD.keyed_at);
  SELECT RAISE(ABORT, 'keying_state') WHERE NEW.status IS NOT OLD.status AND NOT (
    (OLD.status = 'started' AND NEW.status IN ('keyed', 'failed')) OR (OLD.status = 'keyed' AND NEW.status = 'replaced'));
  -- The bind is written while the row is started, and only with the attempt that carries it.
  SELECT RAISE(ABORT, 'keying_fixed') WHERE OLD.status <> 'started' AND
    (NEW.challenge IS NOT OLD.challenge OR NEW.part2_sha256 IS NOT OLD.part2_sha256 OR NEW.expires_at IS NOT OLD.expires_at
      OR NEW.attempts IS NOT OLD.attempts);
  SELECT RAISE(ABORT, 'keying_attempts') WHERE NEW.attempts < OLD.attempts OR NEW.attempts > OLD.attempts + 1;
  SELECT RAISE(ABORT, 'keying_expiry') WHERE NEW.expires_at < OLD.expires_at;
END;

ALTER TABLE nfc_tag_programs ADD COLUMN transport TEXT CHECK (transport IS NULL OR transport IN ('builtin', 'usb', 'bluetooth'));

-- The 0556 definition, with transport frozen like the other identity columns.
CREATE TRIGGER nfc_tag_programs_update BEFORE UPDATE ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.keyset_id IS NOT OLD.keyset_id OR NEW.key_version IS NOT OLD.key_version
    OR NEW.tag_ref IS NOT OLD.tag_ref OR NEW.hint IS NOT OLD.hint OR NEW.actor_type IS NOT OLD.actor_type
    OR NEW.actor_key IS NOT OLD.actor_key OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.staff_id IS NOT OLD.staff_id
    OR NEW.api_key_id IS NOT OLD.api_key_id OR NEW.purpose IS NOT OLD.purpose OR NEW.idem_key IS NOT OLD.idem_key
    OR NEW.created_at IS NOT OLD.created_at
    OR NEW.transport IS NOT OLD.transport;
  SELECT RAISE(ABORT, 'program_job') WHERE NEW.job_id IS NOT OLD.job_id AND (NEW.job_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode
      AND j.scanner_id = NEW.scanner_id AND j.state IN ('pending', 'active')));
  SELECT RAISE(ABORT, 'program_ended') WHERE OLD.state IN ('programmed', 'reset')
    AND NOT (OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
      AND NEW.iv IS NOT OLD.iv AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.ciphertext IS NOT OLD.ciphertext
      AND NEW.state IS OLD.state AND NEW.step IS OLD.step AND NEW.attempts IS OLD.attempts
      AND NEW.error_code IS OLD.error_code AND NEW.refusal IS OLD.refusal AND NEW.released_by IS OLD.released_by
      AND NEW.sess_kek_version IS OLD.sess_kek_version AND NEW.sess_iv IS OLD.sess_iv
      AND NEW.sess_wrapped_dek IS OLD.sess_wrapped_dek AND NEW.sess_ciphertext IS OLD.sess_ciphertext
      AND NEW.tag_id IS OLD.tag_id AND NEW.binding_id IS OLD.binding_id AND NEW.enrollment_id IS OLD.enrollment_id
      AND NEW.updated_at IS OLD.updated_at AND NEW.expires_at IS OLD.expires_at
      AND EXISTS (SELECT 1 FROM key_reseal_marks m
        WHERE m.place = 'nfc_tag_programs' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state IS NOT OLD.state AND NOT (
    (OLD.state = 'started' AND NEW.state IN ('scripted', 'interrupted', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'scripted' AND NEW.state IN ('started', 'programmed', 'interrupted', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'interrupted' AND NEW.state IN ('started', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'abandoned' AND NEW.state IN ('started', 'reset'))
    OR (OLD.state = 'failed' AND NEW.state IN ('abandoned', 'reset')));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state = 'programmed' AND (OLD.step <> 'result' OR NEW.tag_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM nfc_tags t WHERE t.id = NEW.tag_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode
      AND t.tag_ref = NEW.tag_ref));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state = 'reset' AND OLD.state <> 'reset' AND OLD.step <> 'result';
  SELECT RAISE(ABORT, 'program_fixed') WHERE OLD.released_by IS NOT NULL AND NEW.released_by IS NOT OLD.released_by;
  SELECT RAISE(ABORT, 'program_attempts') WHERE NEW.attempts < OLD.attempts OR NEW.attempts > OLD.attempts + 1;
  SELECT RAISE(ABORT, 'program_expiry') WHERE NEW.expires_at < OLD.expires_at;
  SELECT RAISE(ABORT, 'program_keys_fixed') WHERE
    (OLD.kek_version IS NULL AND NEW.kek_version IS NOT NULL AND NOT (OLD.state = 'started' AND NEW.state = 'scripted'))
    OR (OLD.kek_version IS NOT NULL AND NEW.kek_version IS NULL AND NEW.state NOT IN ('programmed', 'reset'))
    OR (OLD.kek_version IS NOT NULL AND NEW.kek_version IS NOT NULL
      AND (NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version < OLD.kek_version OR (NEW.kek_version = OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek)
        OR (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS OLD.wrapped_dek))
      AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.iv IS NOT OLD.iv
        AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.ciphertext IS NOT OLD.ciphertext
        AND NEW.state IS OLD.state AND NEW.sess_kek_version IS OLD.sess_kek_version
        AND NEW.sess_ciphertext IS OLD.sess_ciphertext
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_programs' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext)));
END;
