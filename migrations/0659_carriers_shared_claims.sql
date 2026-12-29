-- The private issuer stores one delivery and one dynamic proof. A stale attempt never frees the card.
CREATE TABLE shared_sun_claims (
  id TEXT PRIMARY KEY NOT NULL,
  media_id TEXT NOT NULL UNIQUE REFERENCES shared_sun_media(id),
  -- Each transition requires the issuer target. Its retirement must not erase a different org's held claim.
  target_id TEXT NOT NULL,
  issuer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  holder_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  holder_session TEXT NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  reader_id TEXT NOT NULL,
  reader_generation INTEGER NOT NULL,
  handoff_digest TEXT NOT NULL UNIQUE CHECK(length(handoff_digest)=64),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+300000),
  state TEXT NOT NULL CHECK(state IN ('pending','proved','activated')),
  evidence_digest TEXT,
  counter INTEGER,
  proved_at INTEGER,
  assignment_id TEXT,
  handle_id TEXT,
  CHECK((state IN ('proved','activated'))=(evidence_digest IS NOT NULL)),
  CHECK((evidence_digest IS NOT NULL)=(counter IS NOT NULL AND proved_at IS NOT NULL)),
  CHECK((state='activated')=(assignment_id IS NOT NULL AND handle_id IS NOT NULL)),
  FOREIGN KEY(org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
-- Erasing an unfinished handover must never release the same stock for direct assignment.
CREATE TRIGGER shared_claim_retire BEFORE DELETE ON shared_sun_claims
WHEN OLD.state<>'activated'
BEGIN UPDATE shared_sun_media SET state='lost' WHERE id=OLD.media_id AND state='stock'; END;
CREATE TRIGGER shared_claim_scope BEFORE INSERT ON shared_sun_claims
WHEN NEW.state<>'pending' OR NEW.issuer_id=NEW.holder_id OR NOT EXISTS(
  SELECT 1 FROM shared_sun_media m JOIN shared_sun_targets t ON t.media_id=m.id
  JOIN profile_relationships r ON r.id=NEW.relationship_id AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
  JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
  JOIN passes p ON p.id=r.pass_id AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
  JOIN users u ON u.id=person.user_id AND u.status='active'
  WHERE m.id=NEW.media_id AND m.state='stock' AND t.id=NEW.target_id AND t.issuer_org_id<>NEW.org_id
    AND r.org_id=NEW.org_id AND r.mode=NEW.mode AND r.pass_id=NEW.pass_id AND person.user_id=NEW.holder_id
    AND r.subject_id=NEW.subject_id AND r.relationship_generation=NEW.relationship_generation
    AND p.owner_generation=NEW.owner_generation AND p.credential_generation=NEW.credential_generation
    AND p.test_data_quarantined=0 AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x
      WHERE x.pass_id=p.id AND x.state='pending')
)
BEGIN SELECT RAISE(ABORT,'shared handoff unavailable'); END;
CREATE TRIGGER shared_claim_transition BEFORE UPDATE ON shared_sun_claims
WHEN NEW.id<>OLD.id OR NEW.media_id<>OLD.media_id OR NEW.target_id<>OLD.target_id
  OR NEW.issuer_id<>OLD.issuer_id OR NEW.holder_id<>OLD.holder_id OR NEW.holder_session<>OLD.holder_session
  OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.pass_id<>OLD.pass_id
  OR NEW.relationship_id<>OLD.relationship_id OR NEW.relationship_generation<>OLD.relationship_generation
  OR NEW.subject_id<>OLD.subject_id OR NEW.owner_generation<>OLD.owner_generation
  OR NEW.credential_generation<>OLD.credential_generation OR NEW.reader_id<>OLD.reader_id
  OR NEW.reader_generation<>OLD.reader_generation OR NEW.handoff_digest<>OLD.handoff_digest
  OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
  OR NOT ((OLD.state='pending' AND NEW.state='proved')
    OR (OLD.state='proved' AND NEW.state='activated' AND NEW.counter=OLD.counter
      AND NEW.proved_at=OLD.proved_at AND NEW.evidence_digest=OLD.evidence_digest))
BEGIN SELECT RAISE(ABORT,'shared handoff changed'); END;
CREATE TRIGGER shared_claim_proof AFTER UPDATE OF state ON shared_sun_claims
WHEN NEW.state='proved'
BEGIN
  SELECT RAISE(ABORT,'shared claim proof unavailable') WHERE NEW.proved_at>=NEW.expires_at
    OR NEW.proved_at<NEW.created_at OR NOT EXISTS(
      SELECT 1 FROM shared_sun_targets t JOIN shared_sun_media m ON m.id=t.media_id
      JOIN nfc_tags tag ON tag.id=t.tag_id AND tag.status='active' AND tag.lost_at IS NULL
      JOIN nfc_tag_sun n ON n.tag_id=t.tag_id AND n.keyset_id=t.keyset_id AND n.key_version=t.key_version
      JOIN nfc_tag_keysets k ON k.id=t.keyset_id AND k.disabled_at IS NULL
      JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=n.key_version AND v.state='active'
      WHERE t.id=NEW.target_id AND m.id=NEW.media_id AND m.state='stock' AND tag.tag_ref=m.target_digest
        AND n.uid_fixed=1 AND n.ctr<NEW.counter AND NEW.counter<=16777215);
  UPDATE nfc_tag_sun SET ctr=NEW.counter,ctr_at=NEW.proved_at
    WHERE tag_id=(SELECT tag_id FROM shared_sun_targets WHERE id=NEW.target_id) AND ctr<NEW.counter;
END;
CREATE TRIGGER shared_claim_assignment BEFORE INSERT ON shared_sun_assignments
WHEN EXISTS(SELECT 1 FROM shared_sun_claims c WHERE c.media_id=NEW.media_id)
AND NOT EXISTS(SELECT 1 FROM shared_sun_claims c WHERE c.media_id=NEW.media_id AND c.state='activated'
 AND c.assignment_id=NEW.id AND c.holder_id=NEW.user_id AND NEW.issued_at<c.expires_at)
BEGIN SELECT RAISE(ABORT,'shared claim must activate first'); END;
CREATE TRIGGER shared_claim_activation BEFORE UPDATE OF state ON shared_sun_claims
WHEN NEW.state='activated' AND NOT EXISTS(
  SELECT 1 FROM shared_sun_targets t JOIN nfc_tag_sun n ON n.tag_id=t.tag_id
    JOIN nfc_tags tag ON tag.id=n.tag_id AND tag.status='active' AND tag.lost_at IS NULL
    JOIN nfc_tag_keysets k ON k.id=n.keyset_id AND k.disabled_at IS NULL
    JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=n.key_version AND v.state='active'
    JOIN shared_sun_media m ON m.id=t.media_id AND m.state='stock'
  WHERE t.id=NEW.target_id AND m.id=NEW.media_id AND n.ctr=NEW.counter
    AND n.keyset_id=t.keyset_id AND n.key_version=t.key_version)
BEGIN SELECT RAISE(ABORT,'shared claim activation unavailable'); END;
