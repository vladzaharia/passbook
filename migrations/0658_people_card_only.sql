ALTER TABLE profile_desk_permissions ADD COLUMN may_card INTEGER NOT NULL DEFAULT 0 CHECK(may_card IN (0,1));
CREATE TABLE profile_card_details (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  assignment_id TEXT NOT NULL,
  assignment_generation INTEGER NOT NULL,
  binding_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  policy_epoch INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  request_revision INTEGER NOT NULL,
  scanner_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+86400000),
  kek_version INTEGER,
  iv BLOB,
  wrapped_dek BLOB,
  ciphertext BLOB,
  ended_at INTEGER,
  CHECK((ended_at IS NULL AND kek_version IS NOT NULL AND iv IS NOT NULL AND wrapped_dek IS NOT NULL AND ciphertext IS NOT NULL)
    OR (ended_at IS NOT NULL AND kek_version IS NULL AND iv IS NULL AND wrapped_dek IS NULL AND ciphertext IS NULL)),
  UNIQUE(org_id,mode,id),
  UNIQUE(org_id,mode,case_id),
  UNIQUE(org_id,mode,scanner_id,staff_id,idempotency_key),
  FOREIGN KEY(org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,assignment_id,assignment_generation)
    REFERENCES carrier_assignments(org_id,mode,id,generation) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,binding_id) REFERENCES credential_bindings(org_id,mode,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX profile_card_one_active ON profile_card_details(org_id,mode,pass_id,request_id,binding_id)
  WHERE ended_at IS NULL;
CREATE INDEX profile_card_expiry ON profile_card_details(expires_at) WHERE ended_at IS NULL;
CREATE TABLE profile_card_views (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  actor_digest TEXT NOT NULL,
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  action_id TEXT NOT NULL,
  presentation_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  outcome TEXT CHECK(outcome IN ('matched','mismatch')),
  outcome_key TEXT,
  used_at INTEGER,
  CHECK(mode='test'),
  CHECK((outcome IS NULL)=(outcome_key IS NULL)),
  CHECK(used_at IS NULL OR outcome='matched'),
  UNIQUE(org_id,mode,case_id),
  UNIQUE(org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY(org_id,mode,record_id) REFERENCES profile_card_details(org_id,mode,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_card_expire BEFORE INSERT ON profile_card_details
BEGIN
  UPDATE profile_card_details SET ended_at=NEW.created_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND binding_id=NEW.binding_id AND request_id=NEW.request_id
      AND expires_at<=NEW.created_at AND ended_at IS NULL;
END;
CREATE TRIGGER profile_card_new BEFORE INSERT ON profile_card_details
WHEN NEW.ended_at IS NOT NULL OR NOT EXISTS(
  SELECT 1 FROM credential_bindings b JOIN carrier_assignments a ON a.id=b.assignment_id
  JOIN profile_relationships r ON r.id=NEW.relationship_id AND r.relationship_generation=NEW.relationship_generation
    AND r.pass_id=b.pass_id AND r.subject_id=b.subject_id AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL AND l.test_person_id=a.test_person_id
  JOIN profile_desk_cases d ON d.id=NEW.case_id AND d.pass_id=b.pass_id AND d.state='open'
    AND d.request_id=NEW.request_id AND d.expires_at>NEW.created_at AND d.staff_id=NEW.staff_id
  WHERE b.id=NEW.binding_id AND b.org_id=NEW.org_id AND b.mode=NEW.mode AND b.pass_id=NEW.pass_id
    AND b.credential_id=NEW.credential_id AND b.assignment_id=NEW.assignment_id AND b.assignment_generation=NEW.assignment_generation
    AND b.state='active' AND a.kind='registered' AND a.closed_at IS NULL
    AND b.owner_generation=NEW.owner_generation AND b.credential_generation=NEW.credential_generation)
BEGIN SELECT RAISE(ABORT,'card-only scope changed'); END;
CREATE TRIGGER profile_card_fixed BEFORE UPDATE ON profile_card_details
WHEN OLD.ended_at IS NOT NULL OR NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode
  OR NEW.case_id<>OLD.case_id OR NEW.pass_id<>OLD.pass_id OR NEW.request_id<>OLD.request_id
  OR NEW.relationship_id<>OLD.relationship_id OR NEW.relationship_generation<>OLD.relationship_generation
  OR NEW.assignment_id<>OLD.assignment_id OR NEW.assignment_generation<>OLD.assignment_generation
  OR NEW.binding_id<>OLD.binding_id OR NEW.credential_id<>OLD.credential_id
  OR NEW.owner_generation<>OLD.owner_generation OR NEW.credential_generation<>OLD.credential_generation
  OR NEW.lifecycle_generation<>OLD.lifecycle_generation OR NEW.check_revision<>OLD.check_revision
  OR NEW.request_revision<>OLD.request_revision OR NEW.policy_epoch<>OLD.policy_epoch
  OR NEW.scanner_id<>OLD.scanner_id OR NEW.staff_id<>OLD.staff_id OR NEW.created_at<>OLD.created_at
  OR NEW.expires_at<>OLD.expires_at OR NEW.payload_digest<>OLD.payload_digest OR NEW.idempotency_key<>OLD.idempotency_key
  OR (NEW.ended_at IS NULL AND (NEW.wrapped_dek IS OLD.wrapped_dek OR NOT (
      (NEW.kek_version>OLD.kek_version AND NEW.ciphertext IS OLD.ciphertext AND NEW.iv IS OLD.iv)
      OR (NEW.kek_version>=OLD.kek_version AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.iv IS NOT OLD.iv
          AND EXISTS (SELECT 1 FROM key_reseal_marks m WHERE m.place='profile_card_details'
             AND m.pk=NEW.id AND m.ciphertext=NEW.ciphertext))
  )))
BEGIN SELECT RAISE(ABORT,'card-only record immutable'); END;
CREATE TRIGGER profile_card_end AFTER UPDATE OF state ON credential_bindings WHEN NEW.state='ended'
BEGIN
  UPDATE profile_card_details SET ended_at=created_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND binding_id=NEW.id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_card_central_choice AFTER UPDATE OF state,revision ON profile_requests
BEGIN
  UPDATE profile_card_details SET ended_at=created_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND request_id=NEW.id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_card_reset AFTER INSERT ON profile_reset_invitations
BEGIN
  UPDATE profile_card_details SET ended_at=NEW.created_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND request_id=NEW.request_id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_card_skip AFTER INSERT ON profile_check_exceptions
BEGIN
  UPDATE profile_card_details SET ended_at=NEW.created_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND request_id=NEW.request_id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_card_view_new BEFORE INSERT ON profile_card_views
WHEN NEW.used_at IS NOT NULL OR NOT EXISTS(
  SELECT 1 FROM profile_card_details d JOIN profile_desk_cases c ON c.org_id=d.org_id AND c.mode=d.mode
    AND c.pass_id=d.pass_id AND c.request_id=d.request_id AND c.relationship_id=d.relationship_id
    AND c.relationship_generation=d.relationship_generation AND c.id=NEW.case_id AND c.state='open'
  WHERE d.org_id=NEW.org_id AND d.mode=NEW.mode AND d.id=NEW.record_id AND d.pass_id=NEW.pass_id
    AND c.actor_digest=NEW.actor_digest AND c.scanner_id=NEW.scanner_id AND c.staff_id=NEW.staff_id
    AND c.session_id=NEW.session_id AND c.admission_operation_key=NEW.operation_key AND c.action_id=NEW.action_id
    AND d.ended_at IS NULL AND d.expires_at>=NEW.expires_at AND c.expires_at>=NEW.expires_at
    AND NEW.expires_at<=NEW.created_at+15000 AND (NEW.outcome IS NULL OR (NEW.outcome='matched' AND d.case_id=c.id)))
BEGIN SELECT RAISE(ABORT,'card-only review scope changed'); END;
CREATE TRIGGER profile_card_view_fixed BEFORE UPDATE ON profile_card_views
WHEN NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.pass_id<>OLD.pass_id
  OR NEW.case_id<>OLD.case_id OR NEW.record_id<>OLD.record_id OR NEW.scanner_id<>OLD.scanner_id
  OR NEW.session_id<>OLD.session_id OR NEW.staff_id<>OLD.staff_id OR NEW.operation_key<>OLD.operation_key
  OR NEW.action_id<>OLD.action_id OR NEW.actor_digest<>OLD.actor_digest OR NEW.created_at<>OLD.created_at
  OR NEW.expires_at<>OLD.expires_at OR NEW.presentation_digest<>OLD.presentation_digest
  OR NOT ((OLD.outcome IS NULL AND NEW.outcome IS NOT NULL AND NEW.used_at IS NULL)
    OR (OLD.outcome='matched' AND NEW.outcome=OLD.outcome AND OLD.used_at IS NULL AND NEW.used_at IS NOT NULL
      AND NEW.used_at<OLD.expires_at AND NEW.outcome_key=OLD.outcome_key))
BEGIN SELECT RAISE(ABORT,'card-only view changed'); END;

CREATE TRIGGER profile_card_assignment_end AFTER UPDATE OF closed_at ON carrier_assignments
WHEN NEW.closed_at IS NOT NULL
BEGIN
  UPDATE profile_card_details SET ended_at=NEW.closed_at,kek_version=NULL,iv=NULL,wrapped_dek=NULL,ciphertext=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND assignment_id=NEW.id AND ended_at IS NULL;
END;
DROP TRIGGER scan_profile_success;
CREATE TRIGGER scan_profile_success BEFORE UPDATE OF state,outcome,pass_id ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND NOT (NEW.direction IS 'out' AND NEW.out_cause IS 'desk' AND NEW.action_kind IS NULL) AND EXISTS (
  SELECT 1 FROM passes p WHERE p.id=NEW.pass_id AND p.profile_required=1)
AND NOT EXISTS (
  SELECT 1 FROM profile_review_attempts a JOIN passes p ON p.id=a.pass_id
  JOIN profile_viewer_receipts v ON v.attempt_id=a.id AND v.outcome='matched'
  JOIN pass_profile_policy_epochs e ON e.pass_id=p.id AND e.epoch=a.policy_epoch
  WHERE a.org_id=NEW.org_id AND a.mode=NEW.mode AND a.pass_id=NEW.pass_id
    AND a.state='used' AND a.scanner_id=NEW.scanner_id AND a.session_id=NEW.session_id
    AND a.operation_key=NEW.idempotency_key AND a.action_id=NEW.action_id
    AND a.owner_generation=p.owner_generation AND a.credential_generation=p.credential_generation
    AND a.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
AND NOT EXISTS (
  SELECT 1 FROM profile_check_exceptions x
  JOIN profile_desk_cases c ON c.org_id=x.org_id AND c.mode=x.mode AND c.pass_id=x.pass_id AND c.id=x.case_id AND c.state='resolved'
  JOIN profile_desk_proofs proof ON proof.org_id=x.org_id AND proof.mode=x.mode AND proof.pass_id=x.pass_id AND proof.id=c.proof_id
  JOIN passes p ON p.org_id=x.org_id AND p.mode=x.mode AND p.id=x.pass_id
  JOIN pass_profile_policy_epochs e ON e.org_id=x.org_id AND e.mode=x.mode AND e.pass_id=x.pass_id AND e.epoch=x.policy_epoch
  WHERE x.org_id=NEW.org_id AND x.mode=NEW.mode AND x.pass_id=NEW.pass_id
    AND x.scanner_id=NEW.scanner_id AND x.session_id=NEW.session_id AND x.staff_id=NEW.staff_id
    AND x.admission_operation_key=NEW.idempotency_key AND x.action_id=NEW.action_id
    AND x.used_at IS NOT NULL AND x.used_at>=x.created_at AND x.used_at<x.expires_at
    AND proof.owner_generation=p.owner_generation AND proof.credential_generation=p.credential_generation
    AND proof.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
AND NOT EXISTS (
  SELECT 1 FROM profile_reset_invitations i JOIN profile_reset_views v ON v.org_id=i.org_id AND v.mode=i.mode AND v.pass_id=i.pass_id AND v.request_id=i.request_id AND v.invitation_id=i.id
  JOIN profile_desk_cases c ON c.org_id=i.org_id AND c.mode=i.mode AND c.pass_id=i.pass_id AND c.id=i.case_id AND c.state='resolved'
  JOIN profile_desk_proofs proof ON proof.org_id=i.org_id AND proof.mode=i.mode AND proof.pass_id=i.pass_id AND proof.id=c.proof_id
  JOIN passes p ON p.org_id=i.org_id AND p.mode=i.mode AND p.id=i.pass_id
  JOIN pass_profile_policy_epochs e ON e.org_id=i.org_id AND e.mode=i.mode AND e.pass_id=i.pass_id AND e.epoch=i.policy_epoch
  WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id AND i.state='used'
    AND i.scanner_id=NEW.scanner_id AND i.session_id=NEW.session_id AND i.staff_id=NEW.staff_id
    AND i.admission_operation_key=NEW.idempotency_key AND i.action_id=NEW.action_id
    AND v.outcome='matched' AND v.consumed_at IS NOT NULL AND v.consumed_at<v.expires_at
    AND proof.owner_generation=p.owner_generation AND proof.credential_generation=p.credential_generation
    AND proof.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
AND NOT EXISTS (
  SELECT 1 FROM profile_card_views v JOIN profile_card_details d ON d.org_id=v.org_id AND d.mode=v.mode
    AND d.pass_id=v.pass_id AND d.id=v.record_id AND d.ended_at IS NULL AND d.expires_at>v.used_at
  JOIN profile_desk_cases c ON c.id=v.case_id AND c.org_id=v.org_id AND c.mode=v.mode AND c.state='resolved'
  JOIN passes p ON p.id=d.pass_id AND p.org_id=d.org_id AND p.mode=d.mode
  JOIN credential_bindings b ON b.id=d.binding_id AND b.org_id=d.org_id AND b.mode=d.mode
    AND b.state='active' AND b.pass_id=d.pass_id AND b.assignment_id=d.assignment_id AND b.assignment_generation=d.assignment_generation
  JOIN carrier_assignments a ON a.id=b.assignment_id AND a.generation=b.assignment_generation AND a.closed_at IS NULL
  JOIN pass_profile_policy_epochs e ON e.pass_id=d.pass_id AND e.org_id=d.org_id AND e.mode=d.mode AND e.epoch=d.policy_epoch
  WHERE v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id AND v.outcome='matched'
    AND v.scanner_id=NEW.scanner_id AND v.session_id=NEW.session_id AND v.staff_id=NEW.staff_id
    AND v.operation_key=NEW.idempotency_key AND v.action_id=NEW.action_id
    AND v.used_at>=v.created_at AND v.used_at<v.expires_at AND d.owner_generation=p.owner_generation
    AND d.credential_generation=p.credential_generation AND d.lifecycle_generation=p.lifecycle_generation
    AND NEW.action_kind='check_in' AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
BEGIN SELECT RAISE(ABORT, 'protected scan requires a matching admission'); END;
