-- A login or a removed value cannot clear the first-entry marker.
CREATE TABLE person_birth_locks (
  person_id TEXT NOT NULL PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  first_set_at INTEGER NOT NULL,
  first_set_by TEXT NOT NULL CHECK(first_set_by IN ('self','verified'))
);
CREATE TRIGGER person_birth_lock_fixed BEFORE UPDATE ON person_birth_locks
BEGIN SELECT RAISE(ABORT,'birth date entry is locked'); END;
CREATE TRIGGER person_birth_lock_retained BEFORE DELETE ON person_birth_locks
WHEN EXISTS (SELECT 1 FROM people WHERE id=OLD.person_id)
BEGIN SELECT RAISE(ABORT,'birth date entry is locked'); END;

-- A reviewer must still have this exact platform role grant. Reappointment
-- cannot revive a previous designation.
CREATE TABLE person_reviewers (
  grant_id TEXT NOT NULL PRIMARY KEY REFERENCES platform_role_grants(id),
  designated_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  revoked_at INTEGER
);

-- No date, image, document number or scanned payload in the review queue.
CREATE TABLE person_corrections (
  id TEXT NOT NULL PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  request_key TEXT NOT NULL CHECK(length(request_key)=32),
  proposal_digest TEXT NOT NULL CHECK(length(proposal_digest)=32),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','disputed','approved','rejected','cancelled','expired')),
  first_review TEXT REFERENCES person_reviewers(grant_id),
  final_review TEXT REFERENCES person_reviewers(grant_id),
  evidence TEXT CHECK(evidence IN ('passport','government_id','attended_review')),
  reviewed_at INTEGER,
  proof_until INTEGER,
  applied_write TEXT UNIQUE REFERENCES profile_writes(id) ON DELETE CASCADE,
  UNIQUE(person_id,request_key),
  CHECK ((state='approved')=(applied_write IS NOT NULL AND final_review IS NOT NULL AND proof_until IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (first_review IS NULL OR first_review IS NOT final_review)
);
CREATE UNIQUE INDEX person_active_correction ON person_corrections(person_id)
  WHERE state IN ('pending','disputed');
CREATE INDEX person_correction_expiry ON person_corrections(state,expires_at);
CREATE TRIGGER person_correction_fixed BEFORE UPDATE ON person_corrections
WHEN OLD.state NOT IN ('pending','disputed') OR NEW.id IS NOT OLD.id OR NEW.person_id IS NOT OLD.person_id
 OR NEW.revision IS NOT OLD.revision OR NEW.recovery_epoch IS NOT OLD.recovery_epoch
 OR NEW.request_key IS NOT OLD.request_key OR NEW.proposal_digest IS NOT OLD.proposal_digest
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR (OLD.first_review IS NOT NULL AND NEW.first_review IS NOT OLD.first_review)
 OR (OLD.state='disputed' AND NEW.state='pending')
BEGIN SELECT RAISE(ABORT,'correction terms are fixed'); END;

CREATE TRIGGER person_birth_slot BEFORE INSERT ON person_fields
WHEN NEW.field='birth_date' AND NEW.slot<>'primary'
BEGIN SELECT RAISE(ABORT,'single birth date only'); END;
CREATE TRIGGER person_birth_entry BEFORE INSERT ON person_field_versions
WHEN EXISTS (SELECT 1 FROM person_fields f WHERE f.id=NEW.field_id AND f.field='birth_date')
 AND NEW.operation='set'
BEGIN
  SELECT CASE WHEN NEW.assurance='endpoint' OR
    (NEW.assurance='self' AND EXISTS(SELECT 1 FROM person_birth_locks WHERE person_id=NEW.person_id))
    OR (NEW.assurance='verified' AND NOT EXISTS(
      SELECT 1 FROM person_corrections c WHERE c.applied_write=NEW.write_id AND c.person_id=NEW.person_id
      AND c.state='approved' AND c.revision+1=NEW.revision AND c.proof_until>NEW.created_at))
    THEN RAISE(ABORT,'verified correction required') END;
  INSERT INTO person_birth_locks(person_id,first_set_at,first_set_by)
  VALUES(NEW.person_id,NEW.created_at,NEW.assurance) ON CONFLICT(person_id) DO NOTHING;
END;

-- A pending case cannot survive a change in the affected account.
CREATE TRIGGER person_correction_invalidate AFTER UPDATE OF recovery_epoch,status ON people
WHEN OLD.recovery_epoch<>NEW.recovery_epoch OR NEW.status<>'active'
BEGIN
  UPDATE person_corrections SET state='cancelled' WHERE person_id=NEW.id AND state IN ('pending','disputed');
END;
