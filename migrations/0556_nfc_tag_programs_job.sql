-- A resumed program takes the current job's id, so its continuations pass the job check. job_id changes only to a live job of the same org, mode and scanner (0560 froze it).
DROP TRIGGER nfc_tag_programs_update;
CREATE TRIGGER nfc_tag_programs_update BEFORE UPDATE ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.keyset_id IS NOT OLD.keyset_id OR NEW.key_version IS NOT OLD.key_version
    OR NEW.tag_ref IS NOT OLD.tag_ref OR NEW.hint IS NOT OLD.hint OR NEW.actor_type IS NOT OLD.actor_type
    OR NEW.actor_key IS NOT OLD.actor_key OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.staff_id IS NOT OLD.staff_id
    OR NEW.api_key_id IS NOT OLD.api_key_id OR NEW.purpose IS NOT OLD.purpose OR NEW.idem_key IS NOT OLD.idem_key
    OR NEW.created_at IS NOT OLD.created_at;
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
