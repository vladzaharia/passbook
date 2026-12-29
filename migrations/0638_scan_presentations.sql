-- The counter moves with reservation. Cancellation and expiry never restore it.
CREATE TABLE scan_presentations (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  binding_id TEXT NOT NULL,
  binding_revision INTEGER NOT NULL,
  tag_id TEXT NOT NULL REFERENCES nfc_tags(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL,
  credential_generation INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  assignment_id TEXT NOT NULL,
  assignment_generation INTEGER NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id) ON DELETE CASCADE,
  event_id TEXT,
  actor_key TEXT NOT NULL,
  actor_digest TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  action_id TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  reference_digest TEXT NOT NULL UNIQUE,
  keyset_id TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  counter INTEGER NOT NULL CHECK(counter > 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  consumed_at INTEGER,
  state TEXT NOT NULL CHECK(state IN ('reserved','cancelled','used')),
  CHECK((state='reserved')=(consumed_at IS NULL)),
  CHECK(consumed_at IS NULL OR consumed_at >= created_at),
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  UNIQUE (tag_id,counter),
  FOREIGN KEY (org_id,mode,binding_id) REFERENCES credential_bindings(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
CREATE INDEX scan_presentations_expiry ON scan_presentations(expires_at);
CREATE TRIGGER scan_presentations_transition BEFORE UPDATE ON scan_presentations
WHEN OLD.state<>'reserved' OR NEW.state NOT IN ('cancelled','used')
  OR NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.pass_id IS NOT OLD.pass_id OR NEW.binding_id IS NOT OLD.binding_id
  OR NEW.binding_revision IS NOT OLD.binding_revision OR NEW.tag_id IS NOT OLD.tag_id
  OR NEW.credential_id IS NOT OLD.credential_id OR NEW.credential_generation IS NOT OLD.credential_generation
  OR NEW.owner_generation IS NOT OLD.owner_generation OR NEW.lifecycle_generation IS NOT OLD.lifecycle_generation
  OR NEW.assignment_id IS NOT OLD.assignment_id OR NEW.assignment_generation IS NOT OLD.assignment_generation
  OR NEW.relationship_id IS NOT OLD.relationship_id OR NEW.relationship_generation IS NOT OLD.relationship_generation
  OR NEW.subject_id IS NOT OLD.subject_id OR NEW.policy_epoch IS NOT OLD.policy_epoch
  OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.event_id IS NOT OLD.event_id
  OR NEW.actor_key IS NOT OLD.actor_key OR NEW.actor_digest IS NOT OLD.actor_digest
  OR NEW.operation_key IS NOT OLD.operation_key OR NEW.action_id IS NOT OLD.action_id
  OR NEW.evidence_digest IS NOT OLD.evidence_digest OR NEW.reference_digest IS NOT OLD.reference_digest
  OR NEW.keyset_id IS NOT OLD.keyset_id OR NEW.key_version IS NOT OLD.key_version OR NEW.counter IS NOT OLD.counter
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR (NEW.state='used' AND NEW.consumed_at>=OLD.expires_at)
BEGIN SELECT RAISE(ABORT,'invalid presentation transition'); END;

-- A stable scoped view keeps the admission grant below the D1 expression depth limit.
CREATE VIEW scan_presentation_bindings AS
SELECT b.org_id,b.mode,p.id AS pass_id,b.id AS binding_id,e.generation AS binding_revision,
  t.id AS tag_id,t.tag_ref,e.id AS credential_id,p.credential_generation,
  p.owner_generation,p.lifecycle_generation,assignment.id AS assignment_id,
  assignment.generation AS assignment_generation,assignment.starts_at,assignment.ends_at,
  r.id AS relationship_id,r.relationship_generation,r.subject_id,policy.epoch AS policy_epoch
FROM credential_bindings b
  JOIN carrier_assignments assignment ON assignment.id=b.assignment_id AND assignment.generation=b.assignment_generation
  JOIN carrier_environments e ON e.id=b.credential_id AND e.system='sun'
  JOIN carriers k ON k.id=b.carrier_id AND k.generation=assignment.generation
  JOIN nfc_tags t ON t.id=e.tag_id AND t.system='sun' AND t.status='active' AND t.lost_at IS NULL
  JOIN carrier_programs j ON j.id=e.program_id AND j.state='commissioned'
  JOIN passes p ON p.id=b.pass_id AND p.owner_generation=b.owner_generation AND p.credential_generation=b.credential_generation
  JOIN pass_profile_policy_epochs policy ON policy.pass_id=p.id
  JOIN profile_relationships r ON r.pass_id=p.id AND r.subject_id=b.subject_id AND r.owner_generation=p.owner_generation
  JOIN carrier_handoffs h ON h.id=assignment.handoff_id AND h.relationship_id=r.id AND h.relationship_generation=r.relationship_generation
  JOIN subject_links l ON l.id=r.subject_link_id AND l.test_person_id=assignment.test_person_id AND l.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
  JOIN users u ON u.id=person.user_id AND u.status='active'
  WHERE b.state='active' AND k.custody_state='assigned' AND e.state='commissioned'
  AND assignment.kind='registered' AND assignment.closed_at IS NULL
  AND p.profile_required=1 AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
  AND p.test_data_quarantined=0 AND r.ended_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM carrier_programs next WHERE next.prior_job_id=j.id)
  AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending');
