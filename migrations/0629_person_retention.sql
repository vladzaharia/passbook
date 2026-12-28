-- Global account privacy follows the owner. A tenant request only affects its own pass.
CREATE VIEW retained_person_versions AS
WITH ranked AS (
  SELECT v.id,v.person_id,v.field_id,v.created_at,f.field,
    row_number() OVER (PARTITION BY v.person_id,v.field_id ORDER BY v.revision DESC) AS rank
  FROM person_field_versions v JOIN person_fields f ON f.id=v.field_id AND f.person_id=v.person_id
)
SELECT id,person_id,field_id,created_at,rank FROM ranked
WHERE rank=1 OR (field IN ('preferred_name','portrait') AND rank<=6);

-- Closing one relationship invalidates that relationship's requests and its family's previous authorization.
CREATE TRIGGER profile_privacy_end AFTER UPDATE OF ended_at ON profile_relationships
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
BEGIN
  UPDATE profile_checks SET revision=revision+1,suppressed=1,updated_at=max(updated_at,NEW.ended_at)
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND subject_id=NEW.subject_id AND suppressed=0
      AND family_id IN (
        SELECT p.family_id FROM profile_requests q JOIN pass_profile_policies p ON p.id=q.pass_policy_id
        WHERE q.org_id=NEW.org_id AND q.mode=NEW.mode AND q.pass_id=NEW.pass_id
          AND q.relationship_id=NEW.id AND q.relationship_generation=NEW.relationship_generation
          AND q.state IN ('upcoming','pending','approved'));
  UPDATE profile_requests SET state='withdrawn',revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND relationship_id=NEW.id
      AND relationship_generation=NEW.relationship_generation AND state IN ('upcoming','pending','approved');
END;

-- A suspended profile cannot keep an upload lease or any open personal relationship.
CREATE TRIGGER profile_privacy_close AFTER UPDATE OF status ON people
WHEN NEW.status<>OLD.status AND NEW.status IN ('suspended','erased')
BEGIN
  UPDATE person_media SET state='superseded' WHERE person_id=NEW.id AND state IN ('pending','writing','staged');
  UPDATE subject_links SET ended_at=max(started_at,NEW.updated_at)
    WHERE ended_at IS NULL AND (person_id=NEW.id OR test_person_id IN (
      SELECT id FROM test_people WHERE user_id=NEW.user_id));
  UPDATE person_delegations SET revoked_at=max(created_at,NEW.updated_at),revision=revision+1
    WHERE delegate_user_id=NEW.user_id AND revoked_at IS NULL;
  UPDATE test_people SET status=NEW.status,recovery_epoch=recovery_epoch+1
    WHERE user_id=NEW.user_id AND status<>'erased' AND status<>NEW.status;
  DELETE FROM person_media WHERE person_id=NEW.id AND NEW.status='erased';
  DELETE FROM person_fields WHERE person_id=NEW.id AND NEW.status='erased';
  DELETE FROM profile_writes WHERE person_id=NEW.id AND NEW.status='erased';
  DELETE FROM person_corrections WHERE person_id=NEW.id AND NEW.status='erased';
END;
