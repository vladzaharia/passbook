-- Private desk challenges carry no pass or beneficiary until a signed-in beneficiary approves one.
CREATE TABLE profile_desk_permissions (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id) ON DELETE CASCADE,
  may_open INTEGER NOT NULL CHECK (may_open IN (0,1)),
  may_reset INTEGER NOT NULL CHECK (may_reset IN (0,1)),
  may_skip INTEGER NOT NULL CHECK (may_skip IN (0,1)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  PRIMARY KEY (org_id,mode,staff_id)
);
CREATE TABLE profile_desk_challenges (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  scanner_id TEXT NOT NULL REFERENCES scanners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  pass_id TEXT NOT NULL,
  permission_revision INTEGER NOT NULL CHECK (permission_revision > 0),
  actor_digest TEXT NOT NULL,
  action_id TEXT NOT NULL,
  admission_operation_key TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 300000),
  cancelled_at INTEGER,
  cancel_key TEXT,
  CHECK ((cancelled_at IS NULL) = (cancel_key IS NULL)),
  UNIQUE (org_id,mode,id),
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  UNIQUE (org_id,mode,pass_id,id),
  FOREIGN KEY (org_id,mode,pass_id) REFERENCES passes(org_id,mode,id) ON DELETE CASCADE
);
CREATE TABLE profile_desk_proofs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  challenge_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  session_id_hash TEXT NOT NULL,
  request_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  access_revision INTEGER NOT NULL,
  notice_digest TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 300000),
  consumed_at INTEGER,
  UNIQUE (org_id,mode,challenge_id),
  UNIQUE (org_id,mode,pass_id,id),
  FOREIGN KEY (org_id,mode,pass_id,challenge_id) REFERENCES profile_desk_challenges(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
CREATE INDEX profile_desk_proof_challenge_scope ON profile_desk_proofs(org_id,mode,pass_id,challenge_id);
CREATE TABLE profile_desk_cases (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  proof_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  actor_digest TEXT NOT NULL,
  action_id TEXT NOT NULL,
  admission_operation_key TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','resolved','cancelled')),
  reason TEXT NOT NULL CHECK (reason IN ('required_refusal','presentation_hold')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 300000),
  UNIQUE (org_id,mode,pass_id,id),
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,proof_id) REFERENCES profile_desk_proofs(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE INDEX profile_desk_open_scope ON profile_desk_cases(org_id,mode,pass_id,request_id,state,expires_at);
CREATE INDEX profile_desk_cases_expiry ON profile_desk_cases(expires_at);

CREATE TABLE profile_desk_presentations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  proof_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  actor_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 300000),
  consumed_at INTEGER,
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,proof_id) REFERENCES profile_desk_proofs(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX profile_desk_presentation_case ON profile_desk_presentations(case_id) WHERE consumed_at IS NULL;

CREATE TRIGGER profile_desk_challenge_immutable BEFORE UPDATE ON profile_desk_challenges
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id
  OR NEW.pass_id IS NOT OLD.pass_id OR NEW.permission_revision IS NOT OLD.permission_revision OR NEW.actor_digest IS NOT OLD.actor_digest OR NEW.action_id IS NOT OLD.action_id OR NEW.admission_operation_key IS NOT OLD.admission_operation_key OR NEW.operation_key IS NOT OLD.operation_key
  OR NEW.token_hash IS NOT OLD.token_hash OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR NEW.cancel_key IS NULL
BEGIN SELECT RAISE(ABORT, 'invalid desk challenge change'); END;
CREATE TRIGGER profile_desk_proof_scope BEFORE INSERT ON profile_desk_proofs
WHEN NOT EXISTS (
  SELECT 1 FROM profile_desk_challenges c
  JOIN profile_requests q ON q.org_id=NEW.org_id AND q.mode=NEW.mode AND q.pass_id=NEW.pass_id AND q.id=NEW.request_id
  JOIN pass_profile_policies p ON p.org_id=q.org_id AND p.mode=q.mode AND p.pass_id=q.pass_id AND p.id=q.pass_policy_id
  JOIN profile_relationships r ON r.org_id=q.org_id AND r.mode=q.mode AND r.pass_id=q.pass_id
    AND r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation AND r.ended_at IS NULL
  JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id AND l.ended_at IS NULL
  JOIN test_people person ON person.org_id=l.org_id AND person.mode=l.mode AND person.id=l.test_person_id
    AND person.user_id=NEW.actor_user_id AND person.status='active'
  WHERE c.id=NEW.challenge_id AND c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.cancelled_at IS NULL
    AND c.expires_at>NEW.created_at AND NEW.expires_at<=c.expires_at AND p.required=1
    AND q.relationship_id=NEW.relationship_id AND q.relationship_generation=NEW.relationship_generation
    AND q.revision=NEW.request_revision
    AND EXISTS (SELECT 1 FROM profile_checks k WHERE k.org_id=q.org_id AND k.mode=q.mode
      AND k.subject_id=r.subject_id AND k.family_id=p.family_id AND k.action=p.action
      AND k.recipient_id=json_extract(p.terms_json,'$.recipientId') AND k.suppressed=1))
BEGIN SELECT RAISE(ABORT, 'invalid desk proof scope'); END;
CREATE TRIGGER profile_desk_proof_immutable BEFORE UPDATE ON profile_desk_proofs
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.request_id IS NOT OLD.request_id OR NEW.relationship_id IS NOT OLD.relationship_id
  OR NEW.relationship_generation IS NOT OLD.relationship_generation OR NEW.challenge_id IS NOT OLD.challenge_id
  OR NEW.actor_user_id IS NOT OLD.actor_user_id OR NEW.session_id_hash IS NOT OLD.session_id_hash
  OR NEW.request_revision IS NOT OLD.request_revision OR NEW.check_revision IS NOT OLD.check_revision
  OR NEW.profile_revision IS NOT OLD.profile_revision OR NEW.recovery_epoch IS NOT OLD.recovery_epoch
  OR NEW.access_revision IS NOT OLD.access_revision OR NEW.notice_digest IS NOT OLD.notice_digest
  OR NEW.policy_epoch IS NOT OLD.policy_epoch
  OR NEW.owner_generation IS NOT OLD.owner_generation OR NEW.credential_generation IS NOT OLD.credential_generation
  OR NEW.lifecycle_generation IS NOT OLD.lifecycle_generation OR NEW.created_at IS NOT OLD.created_at
  OR NEW.expires_at IS NOT OLD.expires_at OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL
BEGIN SELECT RAISE(ABORT, 'invalid desk proof change'); END;
CREATE TRIGGER profile_desk_case_unique BEFORE INSERT ON profile_desk_cases
WHEN NEW.state <> 'open' OR NEW.revision <> 1 OR EXISTS (
  SELECT 1 FROM profile_desk_cases x WHERE x.org_id=NEW.org_id AND x.mode=NEW.mode AND x.pass_id=NEW.pass_id
    AND x.request_id=NEW.request_id AND x.state='open' AND x.expires_at>NEW.created_at)
BEGIN SELECT RAISE(ABORT, 'desk case already open'); END;
CREATE TRIGGER profile_desk_case_immutable BEFORE UPDATE ON profile_desk_cases
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.request_id IS NOT OLD.request_id OR NEW.relationship_id IS NOT OLD.relationship_id
  OR NEW.relationship_generation IS NOT OLD.relationship_generation OR NEW.proof_id IS NOT OLD.proof_id
  OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id
  OR NEW.actor_digest IS NOT OLD.actor_digest OR NEW.action_id IS NOT OLD.action_id OR NEW.admission_operation_key IS NOT OLD.admission_operation_key OR NEW.operation_key IS NOT OLD.operation_key
  OR NEW.reason IS NOT OLD.reason OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR OLD.state <> 'open' OR NEW.state NOT IN ('resolved','cancelled') OR NEW.revision <> OLD.revision+1
BEGIN SELECT RAISE(ABORT, 'invalid desk case change'); END;
CREATE TRIGGER profile_desk_permissions_scope BEFORE INSERT ON profile_desk_permissions
WHEN NOT EXISTS (SELECT 1 FROM scan_staff s WHERE s.id=NEW.staff_id AND s.org_id=NEW.org_id AND s.disabled_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'invalid desk permission staff'); END;
CREATE TRIGGER profile_desk_permissions_revision BEFORE UPDATE ON profile_desk_permissions
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.staff_id IS NOT OLD.staff_id OR NEW.revision <> OLD.revision+1
BEGIN SELECT RAISE(ABORT, 'invalid desk permission revision'); END;
CREATE TRIGGER profile_desk_challenge_scope BEFORE INSERT ON profile_desk_challenges
WHEN NOT EXISTS (
  SELECT 1 FROM scanners s JOIN scanning_devices d ON d.scanner_id=s.id AND d.org_id=s.org_id AND d.mode=s.mode
  JOIN scanning_sessions ss ON ss.id=d.session_id AND ss.org_id=s.org_id AND ss.mode=s.mode
  JOIN scan_staff staff ON staff.id=s.staff_id AND staff.org_id=s.org_id AND staff.disabled_at IS NULL
  JOIN profile_desk_permissions p ON p.org_id=s.org_id AND p.mode=s.mode AND p.staff_id=staff.id AND p.may_open=1
  WHERE s.id=NEW.scanner_id AND s.org_id=NEW.org_id AND s.mode=NEW.mode AND s.revoked_at IS NULL
    AND s.staff_id=NEW.staff_id AND ss.id=NEW.session_id AND ss.status='active' AND p.revision=NEW.permission_revision)
BEGIN SELECT RAISE(ABORT, 'invalid desk challenge scope'); END;
CREATE TRIGGER profile_desk_case_scope BEFORE INSERT ON profile_desk_cases
WHEN NOT EXISTS (
  SELECT 1 FROM profile_desk_proofs p JOIN profile_desk_challenges c ON c.id=p.challenge_id AND c.org_id=p.org_id AND c.mode=p.mode
  WHERE p.id=NEW.proof_id AND p.org_id=NEW.org_id AND p.mode=NEW.mode AND p.pass_id=NEW.pass_id
    AND p.request_id=NEW.request_id AND p.relationship_id=NEW.relationship_id AND p.relationship_generation=NEW.relationship_generation
    AND p.consumed_at=NEW.created_at AND p.expires_at>NEW.created_at AND NEW.expires_at<=p.expires_at
    AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.staff_id
    AND c.actor_digest=NEW.actor_digest AND c.action_id=NEW.action_id AND c.admission_operation_key=NEW.admission_operation_key AND c.cancelled_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'invalid desk case scope'); END;
CREATE TRIGGER profile_desk_presentation_scope BEFORE INSERT ON profile_desk_presentations
WHEN NOT EXISTS (
  SELECT 1 FROM profile_desk_cases c WHERE c.id=NEW.case_id AND c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.pass_id=NEW.pass_id
    AND c.proof_id=NEW.proof_id AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.staff_id
    AND c.actor_digest=NEW.actor_digest AND c.state='open' AND c.expires_at>=NEW.expires_at AND NEW.consumed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'invalid desk presentation scope'); END;
CREATE TRIGGER profile_desk_presentation_immutable BEFORE UPDATE ON profile_desk_presentations
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.case_id IS NOT OLD.case_id OR NEW.proof_id IS NOT OLD.proof_id OR NEW.scanner_id IS NOT OLD.scanner_id
  OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.actor_digest IS NOT OLD.actor_digest
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL
BEGIN SELECT RAISE(ABORT, 'invalid desk presentation change'); END;
CREATE TABLE profile_desk_events (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  actor_digest TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('cancel','reset','skip')),
  case_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_desk_event_immutable BEFORE UPDATE ON profile_desk_events
BEGIN SELECT RAISE(ABORT, 'desk event is immutable'); END;
