-- Only the explicitly delegated Test writer controls the named counter. Timeout is never a return.
CREATE TABLE nfc_sun_authorities (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  tag_id TEXT NOT NULL REFERENCES nfc_tag_sun(tag_id),
  keyset_id TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  binding_id TEXT NOT NULL,
  assignment_generation INTEGER NOT NULL,
  generation INTEGER NOT NULL CHECK(generation>0),
  verifier_id TEXT NOT NULL,
  verifier_point TEXT NOT NULL CHECK(length(verifier_point)=87),
  start_ctr INTEGER NOT NULL CHECK(start_ctr BETWEEN 0 AND 16777214),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+900000),
  state TEXT NOT NULL CHECK(state IN ('delegated','frozen','returned')),
  frozen_at INTEGER,
  final_ctr INTEGER,
  receipt_count INTEGER,
  return_digest TEXT,
  returned_at INTEGER,
  CHECK((state='delegated')=(frozen_at IS NULL)),
  CHECK((state='returned')=(returned_at IS NOT NULL)),
  CHECK((state='returned')=(receipt_count IS NOT NULL)),
  CHECK((state='returned')=(final_ctr IS NOT NULL)),
  CHECK((state='returned')=(return_digest IS NOT NULL)),
  UNIQUE(tag_id,generation),
  UNIQUE(org_id,mode,id)
);
CREATE UNIQUE INDEX nfc_sun_authority_open ON nfc_sun_authorities(tag_id) WHERE state<>'returned';
CREATE UNIQUE INDEX nfc_sun_writer_open ON nfc_sun_authorities(org_id,mode,verifier_id) WHERE state<>'returned';
CREATE TABLE nfc_sun_authority_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  authority_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK(sequence BETWEEN 1 AND 128),
  counter INTEGER NOT NULL CHECK(counter BETWEEN 1 AND 16777215),
  observed_at INTEGER NOT NULL,
  operation_digest TEXT NOT NULL CHECK(length(operation_digest)=64),
  UNIQUE(authority_id,sequence),
  UNIQUE(authority_id,counter),
  UNIQUE(org_id,mode,operation_digest),
  FOREIGN KEY(org_id,mode,authority_id) REFERENCES nfc_sun_authorities(org_id,mode,id)
);
CREATE TRIGGER nfc_sun_authority_scope BEFORE INSERT ON nfc_sun_authorities
WHEN NEW.state<>'delegated' OR NEW.generation<>1+coalesce((
  SELECT max(generation) FROM nfc_sun_authorities WHERE tag_id=NEW.tag_id),0)
OR NOT EXISTS (
  SELECT 1 FROM nfc_tags t JOIN nfc_tag_sun n ON n.tag_id=t.id
  JOIN nfc_tag_keysets k ON k.id=n.keyset_id AND k.per_tag=1 AND k.disabled_at IS NULL
  JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=n.key_version AND v.state='active'
  JOIN carrier_environments e ON e.tag_id=t.id AND e.system='sun' AND e.state='commissioned'
  JOIN carriers c ON c.id=e.carrier_id AND c.profile='sun' AND c.custody_state='assigned'
  JOIN carrier_programs j ON j.id=e.program_id AND j.issuer_ref=t.org_id AND j.state='commissioned'
    AND j.keyset_ref=k.id AND j.key_version=n.key_version AND j.target_ref=t.tag_ref AND j.slug=k.slug
  JOIN credential_bindings b ON b.credential_id=e.id AND b.state='active' AND b.id=NEW.binding_id
  JOIN carrier_assignments ca ON ca.id=b.assignment_id AND ca.generation=b.assignment_generation
    AND ca.closed_at IS NULL AND ca.starts_at<=NEW.created_at AND (ca.ends_at IS NULL OR ca.ends_at>=NEW.expires_at)
  JOIN passes p ON p.id=b.pass_id AND p.status='active' AND p.profile_required=0 AND p.test_data_quarantined=0
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.owner_generation=b.owner_generation
    AND p.credential_generation=b.credential_generation
  WHERE t.org_id=NEW.org_id AND t.mode=NEW.mode AND t.id=NEW.tag_id AND t.system='sun'
    AND t.status='active' AND t.lost_at IS NULL AND n.uid_fixed=1 AND n.kek_version IS NOT NULL
    AND n.ctr=NEW.start_ctr AND n.ctr>=j.counter AND n.keyset_id=NEW.keyset_id AND n.key_version=NEW.key_version
    AND k.org_id=t.org_id AND k.mode=t.mode AND k.slug NOT GLOB 'pb-*'
    AND c.generation=ca.generation AND ca.generation=NEW.assignment_generation
    AND NOT EXISTS (SELECT 1 FROM carrier_station_evidence proof WHERE proof.job_id=j.id)
    AND NOT EXISTS (SELECT 1 FROM carrier_programs subsequent WHERE subsequent.prior_job_id=j.id)
    AND NOT EXISTS (SELECT 1 FROM shared_sun_targets shared WHERE shared.tag_id=t.id)
    AND NOT EXISTS (SELECT 1 FROM shared_sun_media shared WHERE shared.target_digest=t.tag_ref OR shared.environment_id=e.id)
    AND NOT EXISTS (SELECT 1 FROM scan_presentations pending WHERE pending.tag_id=t.id
      AND pending.state='reserved' AND pending.expires_at>NEW.created_at)
    AND NOT EXISTS (SELECT 1 FROM tag_bindings old WHERE old.tag_id=t.id AND old.ended_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=p.id AND transfer.state='pending')
    AND NOT EXISTS (SELECT 1 FROM admission_allocations alloc WHERE alloc.pass_id=p.id AND alloc.state='active')
)
BEGIN SELECT RAISE(ABORT,'dedicated SUN stock unavailable'); END;

CREATE TRIGGER nfc_sun_authority_fence BEFORE UPDATE OF ctr,ctr_at,key_version,keyset_id,uid_fixed ON nfc_tag_sun
WHEN EXISTS(SELECT 1 FROM nfc_sun_authorities l WHERE l.tag_id=OLD.tag_id AND l.state<>'returned')
BEGIN SELECT RAISE(ABORT,'SUN counter delegated'); END;
CREATE TRIGGER nfc_sun_authority_shared BEFORE INSERT ON shared_sun_media
WHEN EXISTS(SELECT 1 FROM nfc_sun_authorities l JOIN nfc_tags t ON t.id=l.tag_id
  JOIN carrier_environments e ON e.tag_id=t.id
  WHERE l.state<>'returned' AND (NEW.target_digest=t.tag_ref OR NEW.environment_id=e.id))
BEGIN SELECT RAISE(ABORT,'SUN stock delegated'); END;
CREATE TRIGGER nfc_sun_authority_assignment BEFORE UPDATE OF state ON credential_bindings
WHEN EXISTS(SELECT 1 FROM nfc_sun_authorities l WHERE l.binding_id=OLD.id AND l.state<>'returned')
BEGIN SELECT RAISE(ABORT,'SUN binding delegated'); END;
CREATE TRIGGER nfc_sun_authority_reprogram BEFORE INSERT ON carrier_programs
WHEN EXISTS(SELECT 1 FROM nfc_sun_authorities l JOIN nfc_tags t ON t.id=l.tag_id
  WHERE l.state<>'returned' AND t.org_id=NEW.issuer_ref AND t.tag_ref=NEW.target_ref)
BEGIN SELECT RAISE(ABORT,'SUN stock delegated'); END;

CREATE TRIGGER nfc_sun_authority_receipt_guard BEFORE INSERT ON nfc_sun_authority_receipts
WHEN NOT EXISTS(SELECT 1 FROM nfc_sun_authorities l WHERE l.id=NEW.authority_id AND l.state='frozen'
  AND l.org_id=NEW.org_id AND l.mode=NEW.mode AND NEW.observed_at>=l.created_at AND NEW.observed_at<l.expires_at
  AND NEW.observed_at<=l.frozen_at AND NEW.sequence=1+coalesce((
    SELECT max(sequence) FROM nfc_sun_authority_receipts r WHERE r.authority_id=l.id),0)
  AND NEW.counter>coalesce((SELECT max(counter) FROM nfc_sun_authority_receipts r WHERE r.authority_id=l.id),l.start_ctr)
  AND NEW.observed_at>=coalesce((SELECT max(observed_at) FROM nfc_sun_authority_receipts r WHERE r.authority_id=l.id),l.created_at))
BEGIN SELECT RAISE(ABORT,'SUN journal discontinuity'); END;
CREATE TRIGGER nfc_sun_authority_receipts_immutable BEFORE UPDATE ON nfc_sun_authority_receipts
BEGIN SELECT RAISE(ABORT,'SUN receipt immutable'); END;
CREATE TRIGGER nfc_sun_authority_transition BEFORE UPDATE ON nfc_sun_authorities
WHEN NEW.id<>OLD.id OR NEW.tag_id<>OLD.tag_id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode
  OR NEW.binding_id<>OLD.binding_id OR NEW.assignment_generation<>OLD.assignment_generation
  OR NEW.keyset_id<>OLD.keyset_id OR NEW.key_version<>OLD.key_version
  OR NEW.generation<>OLD.generation OR NEW.verifier_id<>OLD.verifier_id OR NEW.verifier_point<>OLD.verifier_point
  OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at OR NEW.start_ctr<>OLD.start_ctr
  OR NOT ((OLD.state='delegated' AND NEW.state='frozen' AND NEW.frozen_at>=NEW.created_at)
    OR (OLD.state='frozen' AND NEW.state='returned' AND NEW.frozen_at=OLD.frozen_at
      AND NEW.returned_at>=OLD.frozen_at
      AND NEW.receipt_count=(SELECT count(*) FROM nfc_sun_authority_receipts r WHERE r.authority_id=OLD.id)
      AND NEW.final_ctr=coalesce((SELECT max(counter) FROM nfc_sun_authority_receipts r WHERE r.authority_id=OLD.id),OLD.start_ctr)
      AND EXISTS(SELECT 1 FROM nfc_tag_sun n WHERE n.tag_id=OLD.tag_id AND n.ctr=OLD.start_ctr
        AND n.keyset_id=OLD.keyset_id AND n.key_version=OLD.key_version)))
BEGIN SELECT RAISE(ABORT,'SUN authority changed'); END;
CREATE TRIGGER nfc_sun_authority_return AFTER UPDATE OF state ON nfc_sun_authorities
WHEN NEW.state='returned'
BEGIN
  UPDATE nfc_tag_sun SET ctr=NEW.final_ctr,ctr_at=NEW.returned_at
    WHERE tag_id=NEW.tag_id AND ctr=NEW.start_ctr AND NEW.final_ctr>NEW.start_ctr;
END;
