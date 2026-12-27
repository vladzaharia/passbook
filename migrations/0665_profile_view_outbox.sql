-- A destination is a single consent for a pass and audience. This is a coalescing
-- invalidation outbox, never a second copy of a profile or a bearer grant.
CREATE TABLE profile_view_outbox (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  check_id TEXT NOT NULL,
  owner_generation INTEGER NOT NULL,
  policy_epoch INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  follow INTEGER NOT NULL CHECK (follow IN (0,1)),
  initial_revision INTEGER NOT NULL,
  desired_revision INTEGER NOT NULL CHECK (desired_revision>=initial_revision),
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation>=1),
  closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0,1)),
  expires_at INTEGER NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged BETWEEN 0 AND generation),
  acknowledged_at INTEGER,
  applied_revision INTEGER,
  CHECK (closed=0 OR applied_revision IS NULL),
  CHECK (follow=1 OR desired_revision=initial_revision),
  CHECK (applied_revision IS NULL OR (acknowledged=generation AND applied_revision=desired_revision)),
  FOREIGN KEY (org_id,mode,pass_id,request_id,id)
    REFERENCES profile_decisions(org_id,mode,pass_id,request_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,person_id) REFERENCES test_people(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY (check_id) REFERENCES profile_checks(id) ON DELETE CASCADE
);
CREATE INDEX profile_view_by_person ON profile_view_outbox(person_id) WHERE closed=0;
CREATE INDEX profile_view_by_relationship ON profile_view_outbox(relationship_id) WHERE closed=0;
CREATE INDEX profile_view_by_check ON profile_view_outbox(check_id) WHERE closed=0;
CREATE INDEX profile_view_by_request ON profile_view_outbox(request_id) WHERE closed=0;
CREATE INDEX profile_view_by_pass ON profile_view_outbox(pass_id) WHERE closed=0;
CREATE INDEX profile_view_pending ON profile_view_outbox(generation,id) WHERE acknowledged<generation;
CREATE INDEX profile_view_expiring ON profile_view_outbox(expires_at,id) WHERE closed=0;

CREATE TRIGGER profile_view_decision AFTER INSERT ON profile_decisions
WHEN NEW.operation='accept'
BEGIN
  INSERT INTO profile_view_outbox
    (id,org_id,mode,pass_id,request_id,relationship_id,person_id,check_id,
     owner_generation,policy_epoch,recovery_epoch,follow,initial_revision,desired_revision,expires_at)
  SELECT NEW.id,q.org_id,q.mode,q.pass_id,q.id,r.id,person.id,c.id,
    r.owner_generation,e.epoch,person.recovery_epoch,
    (json_extract(pin.terms_json,'$.updates')='follow_updates' AND json_extract(pin.terms_json,'$.use')='ongoing'),
    person.profile_revision,person.profile_revision,
    min(NEW.created_at+1000*json_extract(pin.terms_json,'$.durationSeconds'),
        coalesce((SELECT expires_at FROM person_delegations WHERE id=NEW.delegation_id),9223372036854775807))
  FROM profile_requests q
  JOIN pass_profile_policies pin ON pin.id=q.pass_policy_id AND pin.pass_id=q.pass_id
    AND json_extract(pin.terms_json,'$.channel')='staff_view'
  JOIN pass_profile_policy_epochs e ON e.pass_id=q.pass_id
  JOIN profile_relationships r ON r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation
    AND r.ended_at IS NULL
  JOIN profile_checks c ON c.org_id=q.org_id AND c.mode=q.mode AND c.subject_id=r.subject_id
    AND c.family_id=pin.family_id AND c.action=pin.action AND c.recipient_id=json_extract(pin.terms_json,'$.recipientId')
    AND c.revision=NEW.check_revision AND c.suppressed=0
  JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
  JOIN test_people person ON person.id=l.test_person_id AND person.user_id=COALESCE(NEW.beneficiary_user_id,NEW.actor_user_id)
    AND person.status='active' AND person.org_id=q.org_id AND person.mode=q.mode
  WHERE q.id=NEW.request_id AND q.pass_id=NEW.pass_id AND q.org_id=NEW.org_id AND q.mode=NEW.mode
    AND q.revision=NEW.request_revision AND q.state='approved';
END;

-- Invalidate the reference in the same write as the change. A later job cannot re-open a closed destination.
CREATE TRIGGER profile_view_person AFTER UPDATE OF profile_revision,recovery_epoch,status ON test_people
WHEN NEW.profile_revision!=OLD.profile_revision OR NEW.recovery_epoch!=OLD.recovery_epoch OR NEW.status!=OLD.status
BEGIN
  UPDATE profile_view_outbox SET
    generation=generation+1,applied_revision=NULL,
    closed=(follow=0 OR NEW.recovery_epoch!=recovery_epoch OR NEW.status!='active'),
    desired_revision=CASE WHEN follow=1 AND NEW.recovery_epoch=recovery_epoch AND NEW.status='active'
      THEN NEW.profile_revision ELSE desired_revision END
  WHERE person_id=NEW.id AND closed=0;
END;
CREATE TRIGGER profile_view_delegation AFTER UPDATE OF revoked_at ON person_delegations
WHEN NEW.revoked_at IS NOT NULL
BEGIN
  UPDATE profile_view_outbox SET generation=generation+1,closed=1,applied_revision=NULL
    WHERE id IN (SELECT id FROM profile_decisions WHERE delegation_id=NEW.id) AND closed=0;
END;
CREATE TRIGGER profile_view_request AFTER UPDATE OF revision ON profile_requests
WHEN NEW.revision!=OLD.revision
BEGIN
  UPDATE profile_view_outbox SET generation=generation+1,closed=1,applied_revision=NULL
    WHERE request_id=NEW.id AND closed=0;
END;
CREATE TRIGGER profile_view_relationship AFTER UPDATE OF ended_at ON profile_relationships
WHEN NEW.ended_at IS NOT NULL
BEGIN
  UPDATE profile_view_outbox SET generation=generation+1,closed=1,applied_revision=NULL
    WHERE relationship_id=NEW.id AND closed=0;
END;
CREATE TRIGGER profile_view_epoch AFTER UPDATE OF epoch ON pass_profile_policy_epochs
WHEN OLD.epoch!=NEW.epoch
BEGIN
  UPDATE profile_view_outbox SET generation=generation+1,closed=1,applied_revision=NULL
    WHERE pass_id=NEW.pass_id AND closed=0;
END;
CREATE TRIGGER profile_view_monotone BEFORE UPDATE ON profile_view_outbox
WHEN NEW.id!=OLD.id OR NEW.org_id!=OLD.org_id OR NEW.mode!=OLD.mode OR NEW.pass_id!=OLD.pass_id
  OR NEW.request_id!=OLD.request_id OR NEW.relationship_id!=OLD.relationship_id OR NEW.person_id!=OLD.person_id
  OR NEW.check_id!=OLD.check_id OR NEW.owner_generation!=OLD.owner_generation OR NEW.policy_epoch!=OLD.policy_epoch
  OR NEW.recovery_epoch!=OLD.recovery_epoch OR NEW.follow!=OLD.follow OR NEW.initial_revision!=OLD.initial_revision
  OR NEW.expires_at!=OLD.expires_at OR NEW.closed<OLD.closed OR NEW.acknowledged<OLD.acknowledged
  OR NEW.desired_revision<OLD.desired_revision OR NEW.generation<OLD.generation
  OR ((NEW.desired_revision!=OLD.desired_revision OR NEW.closed!=OLD.closed) AND NEW.generation!=OLD.generation+1)
BEGIN SELECT RAISE(ABORT,'stale profile destination'); END;
-- A projection is an authorized reference. It contains no values and grants no access to a reader.
CREATE VIEW profile_projection_candidates AS
SELECT dest.org_id,dest.mode,dest.pass_id,dest.id,dest.generation,dest.desired_revision,
       dest.expires_at,pin.terms_json
FROM profile_view_outbox dest
JOIN profile_decisions d ON d.id=dest.id AND d.request_id=dest.request_id AND d.operation='accept'
JOIN profile_requests q ON q.id=dest.request_id AND q.revision=d.request_revision AND q.state='approved'
JOIN profile_relationships r ON r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation
  AND r.id=dest.relationship_id AND r.ended_at IS NULL AND r.owner_generation=dest.owner_generation
JOIN passes p ON p.id=dest.pass_id AND p.org_id=dest.org_id AND p.mode=dest.mode
  AND p.owner_generation=dest.owner_generation AND p.status='active' AND p.deleted_at IS NULL
  AND p.removed_at IS NULL AND p.test_data_quarantined=0
JOIN orgs org ON org.id=p.org_id AND org.status='active'
JOIN pass_profile_policy_epochs e ON e.pass_id=p.id AND e.epoch=dest.policy_epoch
JOIN pass_profile_policies pin ON pin.id=q.pass_policy_id AND pin.pass_id=p.id
JOIN profile_sharing_policies policy ON policy.org_id=pin.org_id AND policy.mode=pin.mode
  AND policy.policy_id=pin.policy_id AND policy.version=pin.policy_version
  AND policy.terms_json=pin.terms_json AND policy.retired_at IS NULL
JOIN subject_links link ON link.id=r.subject_link_id AND link.ended_at IS NULL
JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
JOIN test_people person ON person.id=link.test_person_id AND person.id=dest.person_id
  AND person.status='active' AND person.profile_revision=dest.desired_revision
  AND person.recovery_epoch=dest.recovery_epoch
JOIN users u ON u.id=person.user_id AND u.id=COALESCE(d.beneficiary_user_id,d.actor_user_id) AND u.status='active'
WHERE dest.closed=0 AND dest.mode='test'
  AND (d.delegation_id IS NULL OR EXISTS (
    SELECT 1 FROM person_delegations authority JOIN users delegate ON delegate.id=authority.delegate_user_id
    WHERE authority.id=d.delegation_id AND authority.request_id=d.request_id AND authority.pass_id=d.pass_id
      AND authority.delegate_user_id=d.actor_user_id AND delegate.status='active' AND authority.revoked_at IS NULL
      AND authority.expires_at>=dest.expires_at))
  AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
  AND (SELECT count(*) FROM profile_grant_fields f WHERE f.decision_id=d.id)=json_array_length(pin.terms_json,'$.outputs')
  AND NOT EXISTS (
    SELECT 1 FROM json_each(pin.terms_json,'$.outputs') element
    WHERE NOT EXISTS (SELECT 1 FROM profile_grant_fields f WHERE f.decision_id=d.id
      AND f.output=element.value AND f.assurance=json_extract(pin.terms_json,'$.assurance')));
