-- Console tag jobs (CW-S1a): the Console asks one paired device to write tags. The row is the truth; the hub only rings
-- the device. One live job per device (the partial unique index is the compare-and-swap). The job names its target,
-- lock and count; the device sends none of them. A job's tags are written through nfc_tag_writes / nfc_tag_programs, which
-- carry its id (same org and mode, enforced below).

CREATE TABLE nfc_tag_jobs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('write', 'spares', 'rekey')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'done', 'cancelled', 'expired', 'failed')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  created_by_type TEXT NOT NULL CHECK (created_by_type IN ('user', 'api_key')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  -- The creator's authority when asked (membership, roles, org and user access revisions): a later tag start
  -- re-checks it, and a creator who lost it fails the job.
  creator_epoch TEXT NOT NULL,
  pass_id TEXT REFERENCES passes (id) ON DELETE CASCADE,
  tag_id TEXT,
  binding TEXT CHECK (binding IN ('pass', 'user')),
  lock TEXT NOT NULL DEFAULT 'none' CHECK (lock IN ('none', 'password', 'permanent')),
  target_count INTEGER NOT NULL CHECK (target_count BETWEEN 1 AND 50),
  done_count INTEGER NOT NULL DEFAULT 0 CHECK (done_count BETWEEN 0 AND 50 AND done_count <= target_count),
  take_over INTEGER NOT NULL DEFAULT 0 CHECK (take_over IN (0, 1)),
  created_at INTEGER NOT NULL,
  -- The device fetched the job and shows it.
  shown_at INTEGER,
  -- The last call the device made for this job: idle expiry counts from it.
  last_device_at INTEGER,
  ended_at INTEGER,
  ended_by TEXT CHECK (ended_by IN ('creator', 'device', 'system')),
  error_code TEXT,
  CHECK ((state IN ('pending', 'active')) = (ended_at IS NULL)),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK ((kind = 'write') = (pass_id IS NOT NULL)),
  CHECK ((kind = 'write') = (binding IS NOT NULL)),
  CHECK ((kind = 'rekey') = (tag_id IS NOT NULL)),
  CHECK (kind = 'spares' OR target_count = 1),
  CHECK (kind <> 'rekey' OR (lock = 'none' AND mode = 'live'))
);
CREATE UNIQUE INDEX nfc_tag_jobs_live ON nfc_tag_jobs (org_id, mode, scanner_id) WHERE state IN ('pending', 'active');
CREATE INDEX nfc_tag_jobs_org ON nfc_tag_jobs (org_id, mode, created_at);
CREATE INDEX nfc_tag_jobs_scanner ON nfc_tag_jobs (scanner_id);
CREATE INDEX nfc_tag_jobs_pass ON nfc_tag_jobs (pass_id) WHERE pass_id IS NOT NULL;
CREATE INDEX nfc_tag_jobs_ended ON nfc_tag_jobs (ended_at) WHERE ended_at IS NOT NULL;

-- Insert: a pending job of one tenant on one of its devices, its pass and tag in the same tenant.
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
END;

-- Last, so it runs first: a Live row of a developer org is refused before any other check (see 0156).
CREATE TRIGGER nfc_tag_jobs_developer_no_live BEFORE INSERT ON nfc_tag_jobs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Update: identity and target never change; a live job ends once; the count only grows; an ended job is frozen.
CREATE TRIGGER nfc_tag_jobs_update BEFORE UPDATE ON nfc_tag_jobs
BEGIN
  SELECT RAISE(ABORT, 'job_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.kind IS NOT OLD.kind OR NEW.scanner_id IS NOT OLD.scanner_id
    OR NEW.created_by_type IS NOT OLD.created_by_type OR NEW.created_by_id IS NOT OLD.created_by_id
    OR NEW.created_by_name IS NOT OLD.created_by_name OR NEW.creator_epoch IS NOT OLD.creator_epoch
    OR NEW.pass_id IS NOT OLD.pass_id OR NEW.tag_id IS NOT OLD.tag_id OR NEW.binding IS NOT OLD.binding
    OR NEW.lock IS NOT OLD.lock OR NEW.target_count IS NOT OLD.target_count OR NEW.created_at IS NOT OLD.created_at
    OR (OLD.shown_at IS NOT NULL AND NEW.shown_at IS NOT OLD.shown_at);
  SELECT RAISE(ABORT, 'job_ended') WHERE OLD.state NOT IN ('pending', 'active');
  SELECT RAISE(ABORT, 'job_state') WHERE NEW.state IS NOT OLD.state AND OLD.state = 'active' AND NEW.state = 'pending';
  SELECT RAISE(ABORT, 'job_count') WHERE NEW.done_count < OLD.done_count;
  SELECT RAISE(ABORT, 'job_take_over') WHERE OLD.take_over = 1 AND NEW.take_over = 0 AND NEW.state IN ('pending', 'active');
END;

-- What a device reports it can write. Written only by the device's own PUT, outside the device config revision.
CREATE TABLE nfc_tag_device_caps (
  scanner_id TEXT PRIMARY KEY REFERENCES scanners (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  caps_json TEXT NOT NULL CHECK (json_valid(caps_json)),
  reported_at INTEGER NOT NULL
);
CREATE INDEX nfc_tag_device_caps_org ON nfc_tag_device_caps (org_id, mode);

CREATE TRIGGER nfc_tag_device_caps_insert BEFORE INSERT ON nfc_tag_device_caps
BEGIN
  SELECT RAISE(ABORT, 'caps_tenant') WHERE NOT EXISTS (
    SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode);
END;
CREATE TRIGGER nfc_tag_device_caps_developer_no_live BEFORE INSERT ON nfc_tag_device_caps
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER nfc_tag_device_caps_update BEFORE UPDATE ON nfc_tag_device_caps
BEGIN
  SELECT RAISE(ABORT, 'caps_fixed') WHERE NEW.scanner_id IS NOT OLD.scanner_id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.reported_at < OLD.reported_at;
END;

-- A write or a program of a job names a job of its own org and mode. (nfc_tag_writes.job_id exists since 0531 and its
-- update trigger already freezes it.)
CREATE TRIGGER nfc_tag_writes_job_insert BEFORE INSERT ON nfc_tag_writes
BEGIN
  SELECT RAISE(ABORT, 'write_job') WHERE NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode);
END;

ALTER TABLE nfc_tag_programs ADD COLUMN job_id TEXT;
CREATE TRIGGER nfc_tag_programs_job_insert BEFORE INSERT ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_job') WHERE NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id AND j.mode = NEW.mode);
END;

-- The 0351 definition, with job_id frozen like the other identity columns.
DROP TRIGGER nfc_tag_programs_update;
CREATE TRIGGER nfc_tag_programs_update BEFORE UPDATE ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.keyset_id IS NOT OLD.keyset_id OR NEW.key_version IS NOT OLD.key_version
    OR NEW.tag_ref IS NOT OLD.tag_ref OR NEW.hint IS NOT OLD.hint OR NEW.actor_type IS NOT OLD.actor_type
    OR NEW.actor_key IS NOT OLD.actor_key OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.staff_id IS NOT OLD.staff_id
    OR NEW.api_key_id IS NOT OLD.api_key_id OR NEW.purpose IS NOT OLD.purpose OR NEW.idem_key IS NOT OLD.idem_key
    OR NEW.created_at IS NOT OLD.created_at OR NEW.job_id IS NOT OLD.job_id;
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
