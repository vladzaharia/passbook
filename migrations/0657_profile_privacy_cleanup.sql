-- Closing a beneficiary relationship revokes its live paths even on a retained pass.
CREATE TRIGGER profile_privacy_end_visit AFTER UPDATE OF ended_at ON profile_relationships
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
BEGIN
  UPDATE profile_review_attempts SET state='closed'
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id
      AND relationship_id=NEW.id AND relationship_generation=NEW.relationship_generation
      AND state IN ('waiting','ready');
  UPDATE profile_reset_invitations SET state='cancelled'
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id
      AND relationship_id=NEW.id AND relationship_generation=NEW.relationship_generation
      AND state IN ('open','approved');
  UPDATE profile_desk_cases SET state='cancelled',revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id
      AND relationship_id=NEW.id AND relationship_generation=NEW.relationship_generation AND state='open';
END;

-- Keep the relationship tombstone and suppression. A hold preserves evidence but never opens reads.
CREATE VIEW profile_retention_targets AS
SELECT q.id AS request_id,q.org_id,q.mode,q.pass_id,t.user_id,
  (t.status='erased' OR p.status='erased') AS erased
FROM profile_requests q
JOIN profile_relationships r ON r.org_id=q.org_id AND r.mode=q.mode AND r.pass_id=q.pass_id
  AND r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation
JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id
  AND l.subject_id=r.subject_id
JOIN test_people t ON t.org_id=l.org_id AND t.mode=l.mode AND t.id=l.test_person_id
LEFT JOIN people p ON p.user_id=t.user_id
WHERE NOT EXISTS (SELECT 1 FROM retention_holds h
  WHERE h.org_id=q.org_id AND h.released_at IS NULL AND (h.pass_id IS NULL OR h.pass_id=q.pass_id));

CREATE TRIGGER profile_privacy_erase_visit AFTER UPDATE OF status ON people
WHEN OLD.status<>NEW.status AND NEW.status='erased'
BEGIN
  DELETE FROM profile_desk_proofs WHERE request_id IN (
    SELECT request_id FROM profile_retention_targets WHERE user_id=NEW.user_id AND erased);
  DELETE FROM profile_review_attempts WHERE request_id IN (
    SELECT request_id FROM profile_retention_targets WHERE user_id=NEW.user_id AND erased);
  DELETE FROM profile_decisions WHERE request_id IN (
    SELECT request_id FROM profile_retention_targets WHERE user_id=NEW.user_id AND erased);
END;
