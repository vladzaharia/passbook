-- The authorization names the precise lane and participant. Only an authenticated holder can arm
-- it; one committed parent consumes all its lines at once. No credential or private field is stored.
CREATE TABLE admission_preselections (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  scope_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  session_id_hash TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  user_access_revision INTEGER NOT NULL,
  scanner_generation INTEGER NOT NULL,
  session_generation INTEGER NOT NULL,
  event_generation INTEGER NOT NULL,
  operation_key TEXT NOT NULL,
  guest_approvals TEXT NOT NULL CHECK(json_valid(guest_approvals) AND json_type(guest_approvals)='array'),
  role TEXT NOT NULL CHECK(role IN ('member','guest')),
  included_count INTEGER NOT NULL CHECK(included_count BETWEEN 0 AND 2),
  allowance_id TEXT,
  allowance_revision INTEGER,
  plan_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+60000),
  revoked_at INTEGER,
  consumed_by TEXT,
  CHECK((included_count=0 AND allowance_id IS NULL AND allowance_revision IS NULL)
    OR (role='member' AND included_count>0 AND allowance_id IS NOT NULL AND allowance_revision>0)),
  CHECK(revoked_at IS NULL OR consumed_by IS NULL),
  UNIQUE(org_id,mode,scope_id,id),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id),
  FOREIGN KEY(org_id,mode,scope_id,allowance_id) REFERENCES membership_allowances(org_id,mode,scope_id,id),
  FOREIGN KEY(org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation)
);
CREATE UNIQUE INDEX admission_preselection_operation ON admission_preselections(org_id,mode,scope_id,scanner_id,session_id,operation_key,pass_id);
CREATE INDEX admission_preselection_expiry ON admission_preselections(expires_at);
CREATE TRIGGER admission_preselection_once BEFORE UPDATE ON admission_preselections
WHEN OLD.revoked_at IS NOT NULL OR OLD.consumed_by IS NOT NULL
  OR (NEW.revoked_at IS NULL AND NEW.consumed_by IS NULL)
  OR NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.scope_id<>OLD.scope_id
  OR NEW.scanner_id<>OLD.scanner_id OR NEW.session_id<>OLD.session_id OR NEW.pass_id<>OLD.pass_id
  OR NEW.user_id<>OLD.user_id OR NEW.session_id_hash<>OLD.session_id_hash OR NEW.role<>OLD.role
  OR NEW.operation_key<>OLD.operation_key OR NEW.guest_approvals<>OLD.guest_approvals
  OR NEW.included_count<>OLD.included_count OR NEW.plan_digest<>OLD.plan_digest
  OR NEW.allowance_id IS NOT OLD.allowance_id OR NEW.allowance_revision IS NOT OLD.allowance_revision
  OR NEW.relationship_id<>OLD.relationship_id OR NEW.relationship_generation<>OLD.relationship_generation
  OR NEW.owner_generation<>OLD.owner_generation OR NEW.credential_generation<>OLD.credential_generation
  OR NEW.lifecycle_generation<>OLD.lifecycle_generation OR NEW.profile_revision<>OLD.profile_revision
  OR NEW.recovery_epoch<>OLD.recovery_epoch OR NEW.user_access_revision<>OLD.user_access_revision
  OR NEW.scanner_generation<>OLD.scanner_generation OR NEW.session_generation<>OLD.session_generation
  OR NEW.event_generation<>OLD.event_generation OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
BEGIN SELECT RAISE(ABORT,'preselection is immutable'); END;

CREATE TABLE admission_parties (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  preselection_id TEXT NOT NULL UNIQUE,
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  entrant_count INTEGER NOT NULL CHECK(entrant_count BETWEEN 2 AND 3),
  included_count INTEGER NOT NULL CHECK(included_count BETWEEN 0 AND 2),
  plan_digest TEXT NOT NULL,
  entered_at INTEGER NOT NULL,
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,scanner_id,session_id,operation_key),
  FOREIGN KEY(org_id,mode,scope_id,preselection_id) REFERENCES admission_preselections(org_id,mode,scope_id,id)
);
CREATE TABLE admission_party_lines (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  party_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 3),
  role TEXT NOT NULL CHECK(role IN ('member','included','guest')),
  approval_id TEXT,
  PRIMARY KEY(org_id,mode,scope_id,party_id,ordinal),
  UNIQUE(org_id,mode,scope_id,party_id,unit_id),
  FOREIGN KEY(org_id,mode,scope_id,unit_id) REFERENCES admission_units(org_id,mode,scope_id,id),
  FOREIGN KEY(org_id,mode,scope_id,party_id) REFERENCES admission_parties(org_id,mode,scope_id,id),
  FOREIGN KEY(org_id,mode,scope_id,approval_id) REFERENCES admission_preselections(org_id,mode,scope_id,id)
);
CREATE TRIGGER admission_party_line_check BEFORE INSERT ON admission_party_lines
WHEN NOT EXISTS (
  SELECT 1 FROM admission_parties party JOIN admission_units u ON u.id=NEW.unit_id AND u.scope_id=party.scope_id
  WHERE party.id=NEW.party_id AND party.scope_id=NEW.scope_id AND party.org_id=NEW.org_id AND party.mode=NEW.mode
    AND NEW.ordinal<=party.entrant_count AND (
      (NEW.role='member' AND NEW.ordinal=1 AND NEW.approval_id=party.preselection_id AND u.id=party.id)
      OR (NEW.role='included' AND NEW.ordinal>1 AND u.sponsor_unit_id=party.id AND NEW.approval_id IS NULL)
      OR (NEW.role='guest' AND NEW.ordinal>1 AND EXISTS (
        SELECT 1 FROM admission_preselections approval JOIN ticket_reservations ticket
          ON ticket.scope_id=approval.scope_id AND ticket.pass_id=approval.pass_id AND ticket.state='held'
        WHERE approval.id=NEW.approval_id AND approval.consumed_by=party.id
          AND approval.role='guest' AND approval.pass_id=u.pass_id
          AND approval.operation_key=party.operation_key AND approval.scanner_id=party.scanner_id
          AND approval.session_id=party.session_id AND approval.scope_id=party.scope_id))))
BEGIN SELECT RAISE(ABORT,'party member unavailable'); END;
CREATE TRIGGER admission_party_ticket AFTER INSERT ON admission_party_lines
WHEN NEW.role='guest'
BEGIN
  UPDATE ticket_reservations SET state='used',revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id AND state='held'
      AND pass_id=(SELECT pass_id FROM admission_units WHERE id=NEW.unit_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'guest ticket unavailable') END;
END;
CREATE TRIGGER admission_party_claim BEFORE INSERT ON admission_parties
WHEN NOT EXISTS(
  SELECT 1 FROM scans s JOIN admission_preselections member ON member.id=NEW.preselection_id
  WHERE s.id=NEW.id AND s.org_id=NEW.org_id AND s.mode=NEW.mode AND s.event_id=NEW.scope_id
    AND s.state='done' AND s.outcome='ok' AND s.action_kind='check_in' AND s.direction='in'
    AND s.pass_id=member.pass_id AND s.scanner_id=NEW.scanner_id AND s.session_id=NEW.session_id
    AND s.idempotency_key=NEW.operation_key AND member.operation_key=NEW.operation_key
    AND member.scope_id=NEW.scope_id AND member.scanner_id=NEW.scanner_id AND member.session_id=NEW.session_id
    AND member.expires_at>NEW.entered_at AND member.revoked_at IS NULL AND member.consumed_by IS NULL
    AND member.role='member' AND member.plan_digest=NEW.plan_digest
    AND NEW.included_count=member.included_count AND NEW.entrant_count=1+member.included_count+json_array_length(member.guest_approvals))
BEGIN SELECT RAISE(ABORT,'party confirmation unavailable'); END;
