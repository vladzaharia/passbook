-- The original evidence kind is immutable even if its reservation is later deleted.
ALTER TABLE profile_review_attempts ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (source_kind IN ('unknown','code','local','shared'));
ALTER TABLE profile_review_attempts ADD COLUMN source_id TEXT;
ALTER TABLE profile_review_attempts ADD COLUMN source_action_id TEXT;
CREATE TRIGGER profile_review_source_issue BEFORE INSERT ON profile_review_attempts
WHEN NOT ((NEW.source_kind='unknown' AND NEW.source_id IS NULL AND NEW.source_action_id IS NULL)
 OR (NEW.source_kind='code' AND NEW.source_id IS NULL AND NEW.source_action_id IS NOT NULL)
 OR (NEW.source_kind='local' AND EXISTS (SELECT 1 FROM scan_presentations source WHERE source.id=NEW.source_id AND source.org_id=NEW.org_id
   AND source.mode=NEW.mode AND source.pass_id=NEW.pass_id AND source.scanner_id=NEW.scanner_id AND source.session_id=NEW.session_id
   AND source.operation_key=NEW.operation_key AND source.action_id=NEW.source_action_id AND source.actor_digest=NEW.actor_digest AND source.state='reserved'))
 OR (NEW.source_kind='shared' AND EXISTS (SELECT 1 FROM shared_sun_verdicts source WHERE source.id=NEW.source_id AND source.org_id=NEW.org_id
   AND source.mode=NEW.mode AND source.pass_id=NEW.pass_id AND source.scanner_id=NEW.scanner_id AND source.session_id=NEW.session_id
   AND source.operation_key=NEW.operation_key AND source.action_id=NEW.source_action_id AND source.actor_digest=NEW.actor_digest AND source.state='reserved')))
BEGIN SELECT RAISE(ABORT,'invalid review evidence'); END;
CREATE TRIGGER profile_review_source_fixed BEFORE UPDATE ON profile_review_attempts
WHEN NEW.source_kind IS NOT OLD.source_kind OR NEW.source_id IS NOT OLD.source_id OR NEW.source_action_id IS NOT OLD.source_action_id
BEGIN SELECT RAISE(ABORT,'review evidence is fixed'); END;

-- A profile review approval is associated with the existing badge/PIN override machinery.
-- Its domain-separated hashes can never name an act or undo, and ordinary spending excludes it.
CREATE TABLE profile_override_approvals (
  override_id TEXT PRIMARY KEY REFERENCES scan_overrides(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('code','local','shared')),
  source_id TEXT,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  policy_epoch INTEGER NOT NULL,
  request_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  requester_staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  actor_digest TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  action_id TEXT NOT NULL,
  allowed_actions TEXT NOT NULL,
  permission_revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','opened','used','cancelled')),
  manager_permission_revision INTEGER,
  manager_actions TEXT,
  case_id TEXT,
  presentation_id TEXT,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at>created_at AND expires_at<=created_at+120000),
  CHECK ((source_kind='code')=(source_id IS NULL)),
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY (org_id,mode,pass_id,attempt_id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_override_start BEFORE INSERT ON profile_override_approvals
WHEN NEW.state<>'open' OR NEW.manager_permission_revision IS NOT NULL OR NEW.manager_actions IS NOT NULL OR NEW.case_id IS NOT NULL OR NEW.presentation_id IS NOT NULL OR NEW.used_at IS NOT NULL OR NOT EXISTS (
 SELECT 1 FROM scan_overrides o JOIN profile_review_attempts a ON a.id=NEW.attempt_id
 WHERE o.id=NEW.override_id AND o.org_id=NEW.org_id AND o.mode=NEW.mode AND o.scanner_id=NEW.scanner_id
   AND o.requester_staff_id=NEW.requester_staff_id AND o.kind='act' AND o.needs='manager' AND o.state='open'
   AND o.expires_at=NEW.expires_at AND a.org_id=NEW.org_id AND a.mode=NEW.mode AND a.pass_id=NEW.pass_id
   AND a.request_id=NEW.request_id AND a.source_kind=NEW.source_kind AND a.source_id IS NEW.source_id AND a.relationship_id=NEW.relationship_id AND a.relationship_generation=NEW.relationship_generation
   AND a.policy_epoch=NEW.policy_epoch AND a.owner_generation=NEW.owner_generation AND a.credential_generation=NEW.credential_generation
   AND a.lifecycle_generation=NEW.lifecycle_generation AND a.scanner_id=NEW.scanner_id AND a.session_id=NEW.session_id
   AND a.actor_digest=NEW.actor_digest AND a.action_id=NEW.action_id AND a.expires_at>=NEW.expires_at)
BEGIN SELECT RAISE(ABORT,'invalid profile approval'); END;
CREATE TRIGGER profile_override_fixed BEFORE UPDATE ON profile_override_approvals
WHEN NEW.override_id IS NOT OLD.override_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
 OR NEW.pass_id IS NOT OLD.pass_id OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.request_id IS NOT OLD.request_id
 OR NEW.source_kind IS NOT OLD.source_kind OR NEW.source_id IS NOT OLD.source_id
 OR NEW.relationship_id IS NOT OLD.relationship_id OR NEW.relationship_generation IS NOT OLD.relationship_generation
 OR NEW.policy_epoch IS NOT OLD.policy_epoch OR NEW.request_revision IS NOT OLD.request_revision OR NEW.check_revision IS NOT OLD.check_revision OR NEW.owner_generation IS NOT OLD.owner_generation
 OR NEW.credential_generation IS NOT OLD.credential_generation OR NEW.lifecycle_generation IS NOT OLD.lifecycle_generation
 OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.requester_staff_id IS NOT OLD.requester_staff_id
 OR NEW.actor_digest IS NOT OLD.actor_digest OR NEW.operation_key IS NOT OLD.operation_key OR NEW.action_id IS NOT OLD.action_id
 OR NEW.allowed_actions IS NOT OLD.allowed_actions OR NEW.permission_revision IS NOT OLD.permission_revision
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR NOT ((OLD.state='open' AND NEW.state='opened' AND NEW.manager_permission_revision IS NOT NULL AND json_valid(NEW.manager_actions) AND NEW.case_id IS NOT NULL AND NEW.presentation_id IS NOT NULL AND NEW.used_at IS NULL)
 OR (OLD.state='open' AND NEW.state='cancelled' AND NEW.manager_permission_revision IS NULL AND NEW.manager_actions IS NULL AND NEW.case_id IS NULL AND NEW.presentation_id IS NULL AND NEW.used_at IS NULL)
 OR (OLD.state='opened' AND NEW.state='cancelled' AND NEW.manager_permission_revision IS OLD.manager_permission_revision AND NEW.manager_actions IS OLD.manager_actions AND NEW.case_id IS OLD.case_id AND NEW.presentation_id IS OLD.presentation_id AND NEW.used_at IS NULL)
 OR (OLD.state='opened' AND NEW.state='used' AND NEW.manager_permission_revision IS OLD.manager_permission_revision AND NEW.manager_actions IS OLD.manager_actions AND NEW.case_id IS OLD.case_id AND NEW.presentation_id IS OLD.presentation_id AND NEW.used_at>=NEW.created_at AND NEW.used_at<NEW.expires_at))
BEGIN SELECT RAISE(ABORT,'invalid profile approval transition'); END;
CREATE TRIGGER profile_override_case BEFORE UPDATE OF state ON profile_override_approvals
WHEN NEW.state='opened' AND NOT EXISTS (
 SELECT 1 FROM profile_desk_cases c JOIN profile_desk_presentations p ON p.case_id=c.id AND p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id
 JOIN profile_review_attempts a ON a.id=NEW.attempt_id AND a.org_id=NEW.org_id AND a.mode=NEW.mode AND a.pass_id=NEW.pass_id
 JOIN scan_overrides o ON o.id=NEW.override_id AND o.org_id=NEW.org_id AND o.mode=NEW.mode
 JOIN profile_desk_proofs proof ON proof.id=c.proof_id AND proof.org_id=c.org_id AND proof.mode=c.mode
 JOIN profile_override_handoffs h ON h.override_id=NEW.override_id AND h.org_id=NEW.org_id AND h.mode=NEW.mode AND h.pass_id=NEW.pass_id AND h.challenge_id=proof.challenge_id
 WHERE c.id=NEW.case_id AND p.id=NEW.presentation_id AND c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.pass_id=NEW.pass_id
  AND c.request_id=NEW.request_id AND c.relationship_id=NEW.relationship_id AND c.relationship_generation=NEW.relationship_generation
  AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.requester_staff_id AND c.actor_digest=NEW.actor_digest
  AND c.action_id=NEW.action_id AND c.admission_operation_key=a.operation_key AND c.state='open' AND p.consumed_at IS NULL
  AND o.state='granted' AND o.pin_kind='personal' AND o.approver_staff_id<>o.requester_staff_id
  AND o.grant_expires_at>c.created_at AND o.expires_at>c.created_at AND c.expires_at<=o.grant_expires_at AND c.expires_at<=o.expires_at)
BEGIN SELECT RAISE(ABORT,'invalid profile approval case'); END;
-- The profile transaction marks its holder used before spending the associated override.
CREATE TRIGGER profile_override_only BEFORE UPDATE OF state ON scan_overrides
WHEN NEW.state='used' AND OLD.state<>'used' AND EXISTS (
 SELECT 1 FROM profile_override_approvals p WHERE p.override_id=OLD.id AND p.state<>'used')
BEGIN SELECT RAISE(ABORT,'profile approval requires profile decision'); END;
-- A customer handoff is issued only after a manager has granted this exact review.
CREATE TABLE profile_override_handoffs (
  override_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL UNIQUE,
  FOREIGN KEY (org_id,mode,pass_id) REFERENCES passes(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,challenge_id) REFERENCES profile_desk_challenges(org_id,mode,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_override_handoff_scope BEFORE INSERT ON profile_override_handoffs
WHEN NOT EXISTS (
  SELECT 1 FROM profile_override_approvals v JOIN scan_overrides o ON o.id=v.override_id AND o.org_id=v.org_id AND o.mode=v.mode
  JOIN profile_review_attempts a ON a.id=v.attempt_id AND a.org_id=v.org_id AND a.mode=v.mode AND a.pass_id=v.pass_id
  JOIN profile_desk_challenges c ON c.id=NEW.challenge_id AND c.org_id=NEW.org_id AND c.mode=NEW.mode
  WHERE v.override_id=NEW.override_id AND v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id AND v.state='open'
    AND o.state='granted' AND o.pin_kind='personal' AND o.grant_expires_at>c.created_at AND o.expires_at>c.created_at
    AND c.scanner_id=v.scanner_id AND c.session_id=v.session_id AND c.staff_id=v.requester_staff_id AND c.actor_digest=v.actor_digest
    AND c.action_id=v.action_id AND c.admission_operation_key=a.operation_key AND c.expires_at<=o.grant_expires_at AND c.expires_at<=o.expires_at)
BEGIN SELECT RAISE(ABORT,'invalid manager handoff'); END;
CREATE TRIGGER profile_override_handoff_fixed BEFORE UPDATE ON profile_override_handoffs
BEGIN SELECT RAISE(ABORT,'manager handoff is fixed'); END;

-- The marker survives loss of the approval; its case can never fall back to direct staff authority.
CREATE TABLE profile_desk_manager_cases (
  case_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  override_id TEXT NOT NULL UNIQUE,
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_desk_manager_case_scope BEFORE INSERT ON profile_desk_manager_cases
WHEN NOT EXISTS (SELECT 1 FROM profile_override_approvals v WHERE v.override_id=NEW.override_id AND v.org_id=NEW.org_id
 AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id AND v.case_id=NEW.case_id AND v.state='opened')
BEGIN SELECT RAISE(ABORT,'invalid manager case'); END;
CREATE TRIGGER profile_desk_manager_case_fixed BEFORE UPDATE ON profile_desk_manager_cases
BEGIN SELECT RAISE(ABORT,'manager case is fixed'); END;
