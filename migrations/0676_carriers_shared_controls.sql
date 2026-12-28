-- Holder custody survives a disabled verifier. Never expose an issuer-wide assignment in a pass view.
CREATE VIEW shared_sun_holder_links AS
SELECT h.org_id,h.mode,h.id AS binding_id,h.pass_id,h.relationship_id,h.relationship_generation,
  h.owner_generation,h.subject_id,r.subject_link_id,person.id AS profile_id,person.user_id,h.created_at
FROM shared_sun_handles h
  JOIN shared_sun_components c ON c.handle_id=h.id
  JOIN shared_sun_assignments a ON a.id=c.assignment_id
  JOIN shared_sun_media m ON m.id=a.media_id AND m.state='assigned'
  JOIN profile_relationships r ON r.id=h.relationship_id AND r.relationship_generation=h.relationship_generation
    AND r.subject_id=h.subject_id AND r.ended_at IS NULL AND r.owner_generation=h.owner_generation
  JOIN subject_links l ON l.id=r.subject_link_id AND l.subject_id=h.subject_id AND l.ended_at IS NULL
  JOIN test_people person ON person.id=l.test_person_id AND person.user_id=a.user_id AND person.status='active'
  JOIN credential_subjects s ON s.id=h.subject_id AND s.status='active'
  JOIN passes p ON p.id=h.pass_id AND p.owner_generation=h.owner_generation AND p.credential_generation=h.credential_generation
  JOIN orgs org ON org.id=h.org_id AND org.status='active'
WHERE h.mode='test' AND h.ended_at IS NULL AND p.status='active' AND p.removed_at IS NULL
  AND p.deleted_at IS NULL AND p.test_data_quarantined=0
  AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=h.pass_id AND t.state='pending');

CREATE TABLE shared_sun_holder_actions (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  profile_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  binding_id TEXT NOT NULL UNIQUE,
  operation TEXT NOT NULL CHECK(operation IN ('shared_unlink','shared_lost')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY(org_id,mode,profile_id) REFERENCES test_people(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id) REFERENCES passes(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,binding_id) REFERENCES shared_sun_handles(org_id,mode,id) ON DELETE CASCADE
);
CREATE INDEX shared_sun_holder_actions_profile ON shared_sun_holder_actions(org_id,mode,profile_id);

CREATE TRIGGER shared_sun_holder_current BEFORE INSERT ON shared_sun_holder_actions
WHEN NOT EXISTS (
  SELECT 1 FROM shared_sun_holder_links link WHERE link.org_id=NEW.org_id AND link.mode=NEW.mode
    AND link.pass_id=NEW.pass_id AND link.profile_id=NEW.profile_id AND link.binding_id=NEW.binding_id
    AND link.created_at<=NEW.created_at)
BEGIN SELECT RAISE(ABORT,'card control changed'); END;

CREATE TRIGGER shared_sun_holder_unlink AFTER INSERT ON shared_sun_holder_actions
WHEN NEW.operation='shared_unlink'
BEGIN
  UPDATE shared_sun_handles SET ended_at=NEW.created_at WHERE id=NEW.binding_id AND ended_at IS NULL;
END;

ALTER TABLE shared_sun_media ADD COLUMN lost_at INTEGER
  CHECK(lost_at IS NULL OR (state='lost' AND lost_at>=created_at));

CREATE TRIGGER shared_sun_loss_time BEFORE UPDATE OF state ON shared_sun_media
WHEN NEW.state='lost' AND OLD.state='assigned' AND NEW.lost_at IS NULL
BEGIN SELECT RAISE(ABORT,'invalid issuer transition'); END;

-- Retiring an issuer target also ends custody. The account and tenant evidence have independent retention.
CREATE TRIGGER shared_sun_target_retire AFTER DELETE ON shared_sun_targets
BEGIN
  UPDATE shared_sun_media SET state='lost',
    lost_at=max(created_at,OLD.registered_at,coalesce(
      (SELECT purge_started_at FROM orgs WHERE id=OLD.issuer_org_id),0))
  WHERE id=OLD.media_id AND state IN ('stock','assigned');
END;

-- Only the assigned account may report the physical card lost. End each link so a replacement can be claimed.
CREATE TRIGGER shared_sun_holder_loss AFTER INSERT ON shared_sun_holder_actions
WHEN NEW.operation='shared_lost'
BEGIN
  UPDATE shared_sun_media SET state='lost',lost_at=NEW.created_at WHERE id=(
    SELECT a.media_id FROM shared_sun_assignments a JOIN shared_sun_components c ON c.assignment_id=a.id
    WHERE c.handle_id=NEW.binding_id) AND state='assigned';
END;

CREATE TRIGGER shared_sun_close_lost_links AFTER UPDATE OF state ON shared_sun_media
WHEN NEW.state='lost' AND OLD.state='assigned'
BEGIN
  UPDATE shared_sun_handles SET ended_at=max(created_at,NEW.lost_at) WHERE ended_at IS NULL AND id IN (
    SELECT c.handle_id FROM shared_sun_components c JOIN shared_sun_assignments a ON a.id=c.assignment_id
    WHERE a.media_id=NEW.id);
END;
