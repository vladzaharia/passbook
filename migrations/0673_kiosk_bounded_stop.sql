-- A private, authenticated handoff may prove a single anonymous declined presentation.
-- The stop is never promoted to a persistent family preference.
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
        AND EXISTS (SELECT 1 FROM kiosk_profile_desk_handoffs h
          JOIN profile_review_attempts attempt ON attempt.org_id=h.org_id AND attempt.mode=h.mode AND attempt.pass_id=h.pass_id AND attempt.id=h.attempt_id
          JOIN profile_customer_stops stop ON stop.org_id=attempt.org_id AND stop.mode=attempt.mode AND stop.pass_id=attempt.pass_id AND stop.id=attempt.id AND stop.request_id=attempt.request_id
          WHERE h.org_id=c.org_id AND h.mode=c.mode AND h.pass_id=q.pass_id AND h.challenge_id=c.id
            AND attempt.request_id=q.id AND attempt.relationship_id=q.relationship_id AND attempt.relationship_generation=q.relationship_generation
            AND attempt.scanner_id=c.scanner_id AND attempt.session_id=c.session_id AND attempt.action_id=c.action_id AND attempt.operation_key=c.admission_operation_key
            AND attempt.source_kind='code' AND attempt.state='closed' AND stop.operation='decline' AND attempt.expires_at>NEW.created_at
            AND ((q.state IN ('pending','upcoming') AND q.revision=stop.request_revision+1)
              OR (q.state NOT IN ('pending','upcoming') AND q.revision=stop.request_revision)))
      )
    )
)
BEGIN SELECT RAISE(ABORT, 'invalid desk proof scope'); END;
