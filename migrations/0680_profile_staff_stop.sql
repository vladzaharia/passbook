-- A held decline may be referred by a new closed, staff-bound attempt. It never reopens a prompt.
DROP TRIGGER profile_review_stop_fence;
CREATE TRIGGER profile_review_stop_fence BEFORE INSERT ON profile_review_attempts
WHEN EXISTS(SELECT 1 FROM profile_customer_stops s WHERE s.org_id=NEW.org_id AND s.mode=NEW.mode
  AND s.request_id=NEW.request_id AND s.hold_until>NEW.created_at)
AND NOT (NEW.state='closed' AND NEW.source_kind IN ('code','local') AND EXISTS (
  SELECT 1 FROM profile_customer_stops stop
  JOIN profile_review_attempts original ON original.id=stop.id AND original.org_id=stop.org_id AND original.mode=stop.mode AND original.pass_id=stop.pass_id
  JOIN profile_requests q ON q.id=stop.request_id AND q.org_id=stop.org_id AND q.mode=stop.mode AND q.pass_id=stop.pass_id
  WHERE stop.org_id=NEW.org_id AND stop.mode=NEW.mode AND stop.operation='decline' AND stop.hold_until>NEW.created_at
    AND original.state='closed' AND original.source_kind IN ('code','local')
    AND original.pass_id=NEW.pass_id AND original.request_id=NEW.request_id
    AND original.relationship_id=NEW.relationship_id AND original.relationship_generation=NEW.relationship_generation
    AND original.policy_epoch=NEW.policy_epoch AND original.owner_generation=NEW.owner_generation
    AND original.credential_generation=NEW.credential_generation AND original.lifecycle_generation=NEW.lifecycle_generation
    AND original.scanner_id=NEW.scanner_id AND original.session_id=NEW.session_id
    AND original.actor_digest=NEW.actor_digest AND original.action_id=NEW.action_id
    AND ((q.state IN ('pending','upcoming') AND q.revision=stop.request_revision+1)
      OR (q.state NOT IN ('pending','upcoming') AND q.revision=stop.request_revision)))
  OR (NEW.state='waiting' AND EXISTS(SELECT 1 FROM profile_requests q
    JOIN pass_profile_policies policy ON policy.id=q.pass_policy_id AND policy.org_id=q.org_id AND policy.mode=q.mode AND policy.pass_id=q.pass_id
    JOIN profile_relationships rel ON rel.id=q.relationship_id AND rel.org_id=q.org_id AND rel.mode=q.mode AND rel.pass_id=q.pass_id
    JOIN profile_checks checkrow ON checkrow.org_id=q.org_id AND checkrow.mode=q.mode AND checkrow.subject_id=rel.subject_id
      AND checkrow.family_id=policy.family_id AND checkrow.action=policy.action AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId')
    WHERE q.org_id=NEW.org_id AND q.mode=NEW.mode AND q.pass_id=NEW.pass_id AND q.id=NEW.request_id AND checkrow.suppressed=1)))
BEGIN SELECT RAISE(ABORT,'attended review required'); END;

DROP TRIGGER profile_desk_proof_scope;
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
    AND (
      EXISTS (SELECT 1 FROM profile_checks k WHERE k.org_id=q.org_id AND k.mode=q.mode
        AND k.subject_id=r.subject_id AND k.family_id=p.family_id AND k.action=p.action
        AND k.recipient_id=json_extract(p.terms_json,'$.recipientId') AND k.suppressed=1 AND k.revision=NEW.check_revision)
      OR (
        NOT EXISTS (SELECT 1 FROM profile_checks k WHERE k.org_id=q.org_id AND k.mode=q.mode
          AND k.subject_id=r.subject_id AND k.family_id=p.family_id AND k.action=p.action
          AND k.recipient_id=json_extract(p.terms_json,'$.recipientId') AND k.suppressed=1)
        AND NEW.check_revision=COALESCE((SELECT k.revision FROM profile_checks k WHERE k.org_id=q.org_id AND k.mode=q.mode
          AND k.subject_id=r.subject_id AND k.family_id=p.family_id AND k.action=p.action
          AND k.recipient_id=json_extract(p.terms_json,'$.recipientId') AND k.suppressed=0),0)
        AND (EXISTS (SELECT 1 FROM kiosk_profile_desk_handoffs h
          JOIN profile_review_attempts attempt ON attempt.org_id=h.org_id AND attempt.mode=h.mode AND attempt.pass_id=h.pass_id AND attempt.id=h.attempt_id
          JOIN profile_customer_stops stop ON stop.org_id=attempt.org_id AND stop.mode=attempt.mode AND stop.pass_id=attempt.pass_id AND stop.id=attempt.id AND stop.request_id=attempt.request_id
          WHERE h.org_id=c.org_id AND h.mode=c.mode AND h.pass_id=q.pass_id AND h.challenge_id=c.id
            AND attempt.request_id=q.id AND attempt.relationship_id=q.relationship_id AND attempt.relationship_generation=q.relationship_generation
            AND attempt.scanner_id=c.scanner_id AND attempt.session_id=c.session_id AND attempt.action_id=c.action_id AND attempt.operation_key=c.admission_operation_key
            AND attempt.source_kind='code' AND attempt.state='closed' AND stop.operation='decline' AND attempt.expires_at>NEW.created_at
            AND ((q.state IN ('pending','upcoming') AND q.revision=stop.request_revision+1)
              OR (q.state NOT IN ('pending','upcoming') AND q.revision=stop.request_revision)))
          OR EXISTS (SELECT 1 FROM profile_override_handoffs handoff
            JOIN profile_override_approvals approval ON approval.override_id=handoff.override_id AND approval.org_id=handoff.org_id AND approval.mode=handoff.mode AND approval.pass_id=handoff.pass_id
            JOIN scan_overrides manager ON manager.id=approval.override_id AND manager.org_id=approval.org_id AND manager.mode=approval.mode
            JOIN profile_review_attempts attempt ON attempt.id=approval.attempt_id AND attempt.org_id=approval.org_id AND attempt.mode=approval.mode AND attempt.pass_id=approval.pass_id
            JOIN profile_customer_stops prior ON prior.org_id=attempt.org_id AND prior.mode=attempt.mode AND prior.pass_id=attempt.pass_id AND prior.request_id=attempt.request_id
            JOIN profile_review_attempts original ON original.id=prior.id AND original.org_id=prior.org_id AND original.mode=prior.mode AND original.pass_id=prior.pass_id
            WHERE json_array(handoff.org_id,handoff.mode,handoff.pass_id,handoff.challenge_id,
              approval.state,manager.state,manager.pin_kind,manager.grant_expires_at>NEW.created_at,
              attempt.request_id,attempt.relationship_id,attempt.relationship_generation,attempt.scanner_id,attempt.session_id,
              attempt.action_id,attempt.operation_key,attempt.state,attempt.source_kind IN ('code','local'),attempt.expires_at>NEW.created_at,
              prior.operation,prior.hold_until>NEW.created_at,original.state,original.source_kind IN ('code','local'),
              original.relationship_id,original.relationship_generation,original.policy_epoch,original.owner_generation,
              original.credential_generation,original.lifecycle_generation,original.scanner_id,original.session_id,original.actor_digest,original.action_id,
              (q.state IN ('pending','upcoming') AND q.revision=prior.request_revision+1) OR (q.state NOT IN ('pending','upcoming') AND q.revision=prior.request_revision))
              =json_array(c.org_id,c.mode,q.pass_id,c.id,'open','granted','personal',1,
                q.id,q.relationship_id,q.relationship_generation,c.scanner_id,c.session_id,c.action_id,c.admission_operation_key,
                'closed',1,1,'decline',1,'closed',1,attempt.relationship_id,attempt.relationship_generation,attempt.policy_epoch,
                attempt.owner_generation,attempt.credential_generation,attempt.lifecycle_generation,attempt.scanner_id,attempt.session_id,attempt.actor_digest,attempt.action_id,1)))
      )
    )
)
BEGIN SELECT RAISE(ABORT, 'invalid desk proof scope'); END;

-- Retain the existing scope check for both normal and bounded closed attempts.
DROP TRIGGER profile_attempts_scope;
CREATE TRIGGER profile_attempts_scope BEFORE INSERT ON profile_review_attempts
WHEN (NEW.state <> 'waiting' AND NOT (NEW.state='closed' AND EXISTS(
  SELECT 1 FROM profile_customer_stops stop WHERE stop.org_id=NEW.org_id AND stop.mode=NEW.mode
    AND stop.pass_id=NEW.pass_id AND stop.request_id=NEW.request_id AND stop.operation='decline' AND stop.hold_until>NEW.created_at))) OR NOT EXISTS (
  SELECT 1 FROM profile_requests r JOIN passes p ON p.id=r.pass_id
  JOIN pass_profile_policy_epochs e ON e.pass_id=r.pass_id
  JOIN scanners scanner ON scanner.id=NEW.scanner_id AND scanner.org_id=NEW.org_id AND scanner.mode=NEW.mode
  JOIN scanning_sessions session ON session.id=NEW.session_id AND session.org_id=NEW.org_id AND session.mode=NEW.mode
  WHERE r.id=NEW.request_id AND r.org_id=NEW.org_id AND r.mode=NEW.mode AND r.pass_id=NEW.pass_id
    AND r.relationship_id=NEW.relationship_id AND r.relationship_generation=NEW.relationship_generation
    AND p.owner_generation=NEW.owner_generation AND p.credential_generation=NEW.credential_generation
    AND p.lifecycle_generation=NEW.lifecycle_generation AND e.epoch=NEW.policy_epoch
    AND p.profile_required=1 AND session.status='active')
BEGIN SELECT RAISE(ABORT, 'profile attempt scope mismatch'); END;
