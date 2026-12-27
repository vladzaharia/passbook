ALTER TABLE profile_desk_events ADD COLUMN reason TEXT;
CREATE UNIQUE INDEX profile_desk_events_scope ON profile_desk_events(org_id,mode,pass_id,id);

CREATE TABLE profile_reset_invitations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  case_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  action_id TEXT NOT NULL,
  admission_operation_key TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL,
  request_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  notice_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at>created_at AND expires_at<=created_at+300000),
  state TEXT NOT NULL CHECK (state IN ('open','approved','used','cancelled')),
  UNIQUE (org_id,mode,pass_id,id),
  UNIQUE (org_id,mode,event_id),
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,event_id) REFERENCES profile_desk_events(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
CREATE INDEX profile_reset_open ON profile_reset_invitations(org_id,mode,pass_id,request_id,admission_operation_key,state,expires_at);

CREATE TABLE profile_reset_approvals (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  session_id_hash TEXT NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  access_revision INTEGER NOT NULL,
  key_hash TEXT NOT NULL,
  body_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (org_id,mode,pass_id,id),
  UNIQUE (org_id,mode,pass_id,request_id,invitation_id,id),
  UNIQUE (org_id,mode,invitation_id),
  UNIQUE (org_id,mode,actor_user_id,key_hash),
  FOREIGN KEY (org_id,mode,pass_id,invitation_id) REFERENCES profile_reset_invitations(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TABLE profile_reset_fields (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  output TEXT NOT NULL,
  field_version TEXT NOT NULL,
  assurance TEXT NOT NULL CHECK (assurance IN ('self','endpoint','verified')),
  UNIQUE (approval_id,output),
  FOREIGN KEY (org_id,mode,pass_id,request_id,invitation_id,approval_id) REFERENCES profile_reset_approvals(org_id,mode,pass_id,request_id,invitation_id,id) ON DELETE CASCADE
);
CREATE TABLE profile_check_exceptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  case_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  action_id TEXT NOT NULL,
  admission_operation_key TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL,
  request_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at>created_at AND expires_at<=created_at+300000),
  used_at INTEGER,
  UNIQUE (org_id,mode,event_id),
  UNIQUE (org_id,mode,pass_id,request_id,admission_operation_key),
  FOREIGN KEY (org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,event_id) REFERENCES profile_desk_events(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);

CREATE TRIGGER profile_reset_scope BEFORE INSERT ON profile_reset_invitations
WHEN NEW.state<>'open' OR EXISTS (SELECT 1 FROM profile_reset_invitations x WHERE x.org_id=NEW.org_id AND x.mode=NEW.mode
  AND x.pass_id=NEW.pass_id AND x.request_id=NEW.request_id AND x.admission_operation_key=NEW.admission_operation_key
  AND x.state IN ('open','approved') AND x.expires_at>NEW.created_at)
OR NOT EXISTS (SELECT 1 FROM profile_desk_cases c JOIN profile_desk_events e ON e.org_id=c.org_id AND e.mode=c.mode
  AND e.pass_id=c.pass_id AND e.case_id=c.id AND e.id=NEW.event_id AND e.action='reset'
  WHERE c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.pass_id=NEW.pass_id AND c.id=NEW.case_id AND c.state='resolved'
    AND c.request_id=NEW.request_id AND c.relationship_id=NEW.relationship_id AND c.relationship_generation=NEW.relationship_generation
    AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.staff_id
    AND c.action_id=NEW.action_id AND c.admission_operation_key=NEW.admission_operation_key AND c.expires_at>=NEW.expires_at)
BEGIN SELECT RAISE(ABORT, 'invalid reset scope'); END;
CREATE TRIGGER profile_reset_transition BEFORE UPDATE ON profile_reset_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.request_id IS NOT OLD.request_id OR NEW.relationship_id IS NOT OLD.relationship_id OR NEW.relationship_generation IS NOT OLD.relationship_generation
  OR NEW.case_id IS NOT OLD.case_id OR NEW.event_id IS NOT OLD.event_id OR NEW.scanner_id IS NOT OLD.scanner_id
  OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.action_id IS NOT OLD.action_id
  OR NEW.admission_operation_key IS NOT OLD.admission_operation_key OR NEW.policy_epoch IS NOT OLD.policy_epoch
  OR NEW.request_revision IS NOT OLD.request_revision OR NEW.check_revision IS NOT OLD.check_revision OR NEW.notice_digest IS NOT OLD.notice_digest
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NOT ((OLD.state='open' AND NEW.state IN ('approved','cancelled')) OR (OLD.state='approved' AND NEW.state IN ('used','cancelled')))
BEGIN SELECT RAISE(ABORT, 'invalid reset transition'); END;
CREATE TRIGGER profile_reset_approval_scope BEFORE INSERT ON profile_reset_approvals
WHEN NOT EXISTS (SELECT 1 FROM profile_reset_invitations i WHERE i.id=NEW.invitation_id AND i.org_id=NEW.org_id AND i.mode=NEW.mode
  AND i.pass_id=NEW.pass_id AND i.request_id=NEW.request_id AND i.state='approved' AND i.expires_at>NEW.created_at)
BEGIN SELECT RAISE(ABORT, 'invalid reset approval'); END;
CREATE TRIGGER profile_reset_approval_immutable BEFORE UPDATE ON profile_reset_approvals
BEGIN SELECT RAISE(ABORT, 'reset approval is immutable'); END;
CREATE TRIGGER profile_reset_field_immutable BEFORE UPDATE ON profile_reset_fields
BEGIN SELECT RAISE(ABORT, 'reset field is immutable'); END;
CREATE TRIGGER profile_exception_scope BEFORE INSERT ON profile_check_exceptions
WHEN NEW.used_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM profile_desk_cases c JOIN profile_desk_events e ON e.org_id=c.org_id AND e.mode=c.mode AND e.pass_id=c.pass_id
    AND e.case_id=c.id AND e.id=NEW.event_id AND e.action='skip'
  JOIN profile_requests q ON q.id=c.request_id AND q.org_id=c.org_id AND q.mode=c.mode AND q.pass_id=c.pass_id
  JOIN pass_profile_policies p ON p.id=q.pass_policy_id AND p.org_id=q.org_id AND p.mode=q.mode AND p.pass_id=q.pass_id
  WHERE c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.pass_id=NEW.pass_id AND c.id=NEW.case_id AND c.state='resolved'
    AND c.request_id=NEW.request_id AND c.relationship_id=NEW.relationship_id AND c.relationship_generation=NEW.relationship_generation
    AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.staff_id AND c.action_id=NEW.action_id
    AND c.admission_operation_key=NEW.admission_operation_key AND c.expires_at>=NEW.expires_at AND p.required=1
    AND json_extract(p.terms_json,'$.deskSkip.allowed')=1
    AND NEW.expires_at<=json_extract(p.terms_json,'$.deskSkip.notAfter')
    AND NEW.expires_at<=NEW.created_at+1000*json_extract(p.terms_json,'$.deskSkip.maxDurationSeconds'))
BEGIN SELECT RAISE(ABORT, 'invalid desk skip scope'); END;
CREATE TRIGGER profile_exception_immutable BEFORE UPDATE ON profile_check_exceptions
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.request_id IS NOT OLD.request_id OR NEW.relationship_id IS NOT OLD.relationship_id OR NEW.relationship_generation IS NOT OLD.relationship_generation
  OR NEW.case_id IS NOT OLD.case_id OR NEW.event_id IS NOT OLD.event_id OR NEW.scanner_id IS NOT OLD.scanner_id
  OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.action_id IS NOT OLD.action_id
  OR NEW.admission_operation_key IS NOT OLD.admission_operation_key OR NEW.policy_epoch IS NOT OLD.policy_epoch
  OR NEW.request_revision IS NOT OLD.request_revision OR NEW.check_revision IS NOT OLD.check_revision OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR OLD.used_at IS NOT NULL OR NEW.used_at IS NULL
BEGIN SELECT RAISE(ABORT, 'invalid desk skip change'); END;

CREATE TRIGGER profile_desk_event_scope BEFORE INSERT ON profile_desk_events
WHEN NOT EXISTS (SELECT 1 FROM profile_desk_cases c WHERE c.id=NEW.case_id AND c.org_id=NEW.org_id AND c.mode=NEW.mode
  AND c.pass_id=NEW.pass_id AND c.scanner_id=NEW.scanner_id AND c.session_id=NEW.session_id AND c.staff_id=NEW.staff_id
  AND c.actor_digest=NEW.actor_digest AND c.revision=NEW.case_revision
  AND ((NEW.action='cancel' AND c.state='cancelled' AND NEW.reason IS NULL)
    OR (NEW.action='reset' AND c.state='resolved' AND NEW.reason='reconsider')
    OR (NEW.action='skip' AND c.state='resolved' AND NEW.reason='checked_in_person')))
BEGIN SELECT RAISE(ABORT, 'invalid desk event scope'); END;

CREATE TABLE profile_reset_views (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  staff_auth_epoch INTEGER NOT NULL,
  actor_digest TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at>opened_at AND expires_at<=opened_at+15000),
  outcome TEXT CHECK (outcome IN ('matched','mismatch')),
  outcome_key TEXT,
  recorded_at INTEGER,
  consumed_at INTEGER,
  UNIQUE (org_id,mode,invitation_id),
  FOREIGN KEY (org_id,mode,pass_id,request_id,invitation_id,approval_id)
    REFERENCES profile_reset_approvals(org_id,mode,pass_id,request_id,invitation_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_reset_view_scope BEFORE INSERT ON profile_reset_views
WHEN NEW.outcome IS NOT NULL OR NEW.outcome_key IS NOT NULL OR NEW.recorded_at IS NOT NULL OR NEW.consumed_at IS NOT NULL
OR NOT EXISTS (SELECT 1 FROM profile_reset_invitations i WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id
 AND i.id=NEW.invitation_id AND i.request_id=NEW.request_id AND i.state='approved' AND i.expires_at>=NEW.expires_at
 AND i.scanner_id=NEW.scanner_id AND i.session_id=NEW.session_id AND i.staff_id=NEW.staff_id)
BEGIN SELECT RAISE(ABORT, 'invalid reset view'); END;
CREATE TRIGGER profile_reset_view_transition BEFORE UPDATE ON profile_reset_views
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
 OR NEW.request_id IS NOT OLD.request_id OR NEW.invitation_id IS NOT OLD.invitation_id OR NEW.approval_id IS NOT OLD.approval_id
 OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id
 OR NEW.staff_auth_epoch IS NOT OLD.staff_auth_epoch OR NEW.actor_digest IS NOT OLD.actor_digest
 OR NEW.opened_at IS NOT OLD.opened_at OR NEW.expires_at IS NOT OLD.expires_at
 OR NOT ((OLD.outcome IS NULL AND NEW.outcome IN ('matched','mismatch') AND NEW.outcome_key IS NOT NULL
   AND NEW.recorded_at>=NEW.opened_at AND NEW.recorded_at<NEW.expires_at AND NEW.consumed_at IS NULL)
  OR (OLD.outcome='matched' AND NEW.outcome=OLD.outcome AND NEW.outcome_key IS OLD.outcome_key AND NEW.recorded_at IS OLD.recorded_at
   AND OLD.consumed_at IS NULL AND NEW.consumed_at>=OLD.recorded_at AND NEW.consumed_at<OLD.expires_at))
BEGIN SELECT RAISE(ABORT, 'invalid reset view transition'); END;
