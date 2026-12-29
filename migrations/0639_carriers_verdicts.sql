-- Private issuer registration pins a single physical counter. Shared handles never name an issuer tag.
CREATE TABLE shared_sun_targets (
  id TEXT PRIMARY KEY NOT NULL,
  media_id TEXT NOT NULL UNIQUE REFERENCES shared_sun_media(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL UNIQUE REFERENCES nfc_tag_sun(tag_id) ON DELETE CASCADE,
  issuer_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  keyset_id TEXT NOT NULL REFERENCES nfc_tag_keysets(id),
  key_version INTEGER NOT NULL,
  registered_at INTEGER NOT NULL
);

CREATE TRIGGER shared_sun_target_authority BEFORE INSERT ON shared_sun_targets
WHEN NOT EXISTS (
  SELECT 1 FROM shared_sun_media m JOIN nfc_tags t ON t.id=NEW.tag_id
    JOIN nfc_tag_sun n ON n.tag_id=t.id AND n.keyset_id=NEW.keyset_id AND n.key_version=NEW.key_version
    JOIN nfc_tag_keysets k ON k.id=n.keyset_id AND k.org_id=t.org_id AND k.mode=t.mode
    JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=NEW.key_version AND v.state='active'
  WHERE m.id=NEW.media_id AND m.state='stock' AND m.target_digest=t.tag_ref
    AND t.org_id=NEW.issuer_org_id AND t.mode='test' AND t.system='sun' AND t.status='active' AND t.lost_at IS NULL
    AND k.disabled_at IS NULL AND n.uid_fixed=1 AND NOT EXISTS(SELECT 1 FROM tag_bindings b WHERE b.tag_id=t.id AND b.ended_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM carrier_environments e WHERE e.tag_id=t.id)
)
BEGIN SELECT RAISE(ABORT,'shared issuer registration unavailable'); END;
CREATE TRIGGER shared_sun_target_immutable BEFORE UPDATE ON shared_sun_targets
BEGIN SELECT RAISE(ABORT,'shared issuer registration is immutable'); END;
CREATE TRIGGER shared_sun_target_binding BEFORE INSERT ON tag_bindings
WHEN EXISTS(SELECT 1 FROM shared_sun_targets t WHERE t.tag_id=NEW.tag_id)
BEGIN SELECT RAISE(ABORT,'shared issuer tag'); END;
CREATE TRIGGER shared_sun_target_environment BEFORE INSERT ON carrier_environments
WHEN EXISTS(SELECT 1 FROM shared_sun_targets t WHERE t.tag_id=NEW.tag_id)
BEGIN SELECT RAISE(ABORT,'shared issuer tag'); END;

CREATE TABLE shared_sun_verdicts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  handle_id TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL CHECK(policy_epoch>=0),
  target_id TEXT NOT NULL REFERENCES shared_sun_targets(id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id) ON DELETE CASCADE,
  reader_generation INTEGER NOT NULL,
  writer_generation INTEGER NOT NULL,
  actor_digest TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  action_id TEXT NOT NULL,
  intent_digest TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  reference_digest TEXT NOT NULL UNIQUE,
  counter INTEGER NOT NULL CHECK(counter BETWEEN 1 AND 16777215),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  state TEXT NOT NULL CHECK(state IN ('reserved','used','cancelled')),
  consumed_at INTEGER,
  CHECK((state='reserved')=(consumed_at IS NULL)),
  UNIQUE(org_id,mode,scanner_id,session_id,operation_key),
  UNIQUE(target_id,counter),
  FOREIGN KEY(org_id,mode,handle_id) REFERENCES shared_sun_handles(org_id,mode,id) ON DELETE CASCADE
);
CREATE INDEX shared_sun_verdict_expiry ON shared_sun_verdicts(expires_at);
CREATE TRIGGER shared_sun_verdict_issue BEFORE INSERT ON shared_sun_verdicts
WHEN NEW.state<>'reserved' OR NOT EXISTS (
  SELECT 1 FROM shared_sun_targets target
    JOIN shared_sun_media m ON m.id=target.media_id AND m.state='assigned'
    JOIN nfc_tags t ON t.id=target.tag_id AND t.status='active' AND t.lost_at IS NULL AND t.tag_ref=m.target_digest
    JOIN nfc_tag_sun n ON n.tag_id=t.id AND n.keyset_id=target.keyset_id AND n.key_version=target.key_version
    JOIN nfc_tag_keysets k ON k.id=n.keyset_id AND k.disabled_at IS NULL
    JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=n.key_version AND v.state='active'
    JOIN shared_sun_assignments a ON a.media_id=m.id
    JOIN shared_sun_components c ON c.assignment_id=a.id
    JOIN shared_sun_handles h ON h.id=c.handle_id AND h.ended_at IS NULL
  WHERE target.id=NEW.target_id AND h.id=NEW.handle_id AND h.org_id=NEW.org_id AND h.mode=NEW.mode
    AND h.pass_id=NEW.pass_id AND n.ctr<NEW.counter AND n.uid_fixed=1
)
BEGIN SELECT RAISE(ABORT,'shared issuer presentation unavailable'); END;
-- Only the issuer-backed verdict may cross the tenant boundary to advance the private counter.
CREATE TRIGGER shared_sun_verdict_claim AFTER INSERT ON shared_sun_verdicts
BEGIN
  UPDATE nfc_tag_sun SET ctr=NEW.counter,ctr_at=NEW.created_at
    WHERE tag_id=(SELECT tag_id FROM shared_sun_targets WHERE id=NEW.target_id) AND ctr<NEW.counter;
  SELECT RAISE(ABORT,'shared issuer replay') WHERE changes()<>1;
END;
CREATE TRIGGER shared_sun_verdict_transition BEFORE UPDATE ON shared_sun_verdicts
WHEN OLD.state<>'reserved' OR NEW.state NOT IN ('used','cancelled') OR NEW.consumed_at<OLD.created_at
  OR (NEW.state='used' AND NEW.consumed_at>=OLD.expires_at)
  OR NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.pass_id<>OLD.pass_id
  OR NEW.policy_epoch<>OLD.policy_epoch OR NEW.handle_id<>OLD.handle_id OR NEW.target_id<>OLD.target_id OR NEW.scanner_id<>OLD.scanner_id
  OR NEW.session_id<>OLD.session_id OR NEW.reader_generation<>OLD.reader_generation OR NEW.writer_generation<>OLD.writer_generation
  OR NEW.actor_digest<>OLD.actor_digest OR NEW.operation_key<>OLD.operation_key OR NEW.action_id<>OLD.action_id
  OR NEW.intent_digest<>OLD.intent_digest OR NEW.evidence_digest<>OLD.evidence_digest OR NEW.reference_digest<>OLD.reference_digest
  OR NEW.counter<>OLD.counter OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
BEGIN SELECT RAISE(ABORT,'invalid shared verdict transition'); END;

CREATE VIEW shared_sun_active_handles AS
SELECT h.org_id,h.mode,target.id AS target_id,m.target_digest,target.keyset_id,target.key_version,
  h.id AS handle_id,p.id AS pass_id,r.id AS relationship_id,r.subject_id,coalesce(policy.epoch,0) AS policy_epoch,
  target.issuer_org_id,m.slug,n.ctr
FROM shared_sun_targets target
  JOIN shared_sun_media m ON m.id=target.media_id AND m.state='assigned'
  JOIN shared_sun_assignments holder ON holder.media_id=m.id
  JOIN shared_sun_components c ON c.assignment_id=holder.id
  JOIN shared_sun_handles h ON h.id=c.handle_id AND h.ended_at IS NULL
  JOIN profile_relationships r ON r.id=h.relationship_id AND r.relationship_generation=h.relationship_generation
    AND r.subject_id=h.subject_id AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
  JOIN credential_subjects s ON s.id=l.subject_id AND s.status='active'
  JOIN test_people person ON person.id=l.test_person_id AND person.user_id=holder.user_id AND person.status='active'
  JOIN users u ON u.id=holder.user_id AND u.status='active'
  JOIN passes p ON p.id=h.pass_id AND p.owner_generation=h.owner_generation
    AND p.credential_generation=h.credential_generation AND r.owner_generation=p.owner_generation
  LEFT JOIN pass_profile_policy_epochs policy ON policy.pass_id=p.id
  JOIN nfc_tags t ON t.id=target.tag_id AND t.status='active' AND t.lost_at IS NULL AND t.tag_ref=m.target_digest
  JOIN nfc_tag_sun n ON n.tag_id=t.id AND n.keyset_id=target.keyset_id AND n.key_version=target.key_version
  JOIN nfc_tag_keysets k ON k.id=n.keyset_id AND k.disabled_at IS NULL
  JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=n.key_version AND v.state='active'
  WHERE p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
    AND p.test_data_quarantined=0 AND n.uid_fixed=1
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=p.id AND transfer.state='pending');
