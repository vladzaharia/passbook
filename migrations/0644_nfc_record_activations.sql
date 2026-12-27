-- A signed image is only a reservation until the exact held carrier has been read back.
CREATE TABLE tag_record_write_holds (
  write_id TEXT PRIMARY KEY NOT NULL REFERENCES nfc_tag_writes(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL UNIQUE REFERENCES tag_record_issues(id),
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  job_id TEXT NOT NULL,
  UNIQUE(org_id,mode,job_id)
);
CREATE TABLE tag_record_activations (
  issue_id TEXT PRIMARY KEY NOT NULL REFERENCES tag_record_issues(id),
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  job_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  activated_at INTEGER NOT NULL,
  ended_at INTEGER,
  CHECK(activated_at>=read_at),
  CHECK(ended_at IS NULL OR ended_at>=activated_at),
  UNIQUE(org_id,mode,job_id)
);
CREATE INDEX tag_record_activation_org ON tag_record_activations(org_id,mode,ended_at);
CREATE TRIGGER tag_record_write_scope BEFORE INSERT ON tag_record_write_holds
WHEN NOT EXISTS(
  SELECT 1 FROM tag_record_issues i JOIN nfc_tag_writes w ON w.id=NEW.write_id
    JOIN nfc_tag_jobs j ON j.id=i.job_id AND j.kind='write' AND j.created_by_type='user'
    JOIN credential_bindings b ON b.id=i.binding_id
    JOIN carrier_environments e ON e.id=i.credential_id AND e.system='uid'
    JOIN nfc_tags t ON t.id=e.tag_id
  WHERE i.id=NEW.issue_id AND i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.job_id=NEW.job_id
    AND i.state='signed' AND i.actor=j.created_by_id AND i.step=1 AND w.org_id=i.org_id
    AND w.mode=i.mode AND w.job_id=i.job_id AND w.pass_id=b.pass_id AND w.tag_ref=t.tag_ref
    AND w.scanner_id=j.scanner_id AND w.state='started' AND w.tier='basic' AND w.lock='none'
    AND j.org_id=i.org_id AND j.mode=i.mode AND j.pass_id=b.pass_id AND j.ended_at IS NULL
    AND j.binding='pass' AND j.lock='none' AND j.target_count=1 AND j.done_count=0
)
BEGIN SELECT RAISE(ABORT,'record hold mismatch'); END;
CREATE TRIGGER tag_record_write_immutable BEFORE UPDATE ON tag_record_write_holds
BEGIN SELECT RAISE(ABORT,'record hold immutable'); END;
CREATE TRIGGER tag_record_activation_scope BEFORE INSERT ON tag_record_activations
WHEN NEW.ended_at IS NOT NULL OR NOT EXISTS(
  SELECT 1 FROM tag_record_issues i JOIN tag_record_write_holds h ON h.issue_id=i.id
    JOIN nfc_tag_writes w ON w.id=h.write_id
    JOIN nfc_tag_jobs j ON j.id=h.job_id AND j.org_id=h.org_id AND j.mode=h.mode
    JOIN credential_bindings b ON b.id=i.binding_id AND b.state='active' AND b.assignment_generation=i.assignment_generation
    JOIN carrier_assignments a ON a.id=i.assignment_id AND a.generation=i.assignment_generation AND a.closed_at IS NULL
    JOIN carrier_environments e ON e.id=i.credential_id AND e.state='commissioned'
    JOIN carriers c ON c.id=e.carrier_id AND c.custody_state='assigned' AND c.generation=a.generation
    JOIN nfc_tags t ON t.id=e.tag_id AND t.status='active' AND t.lost_at IS NULL
    JOIN passes p ON p.id=b.pass_id AND p.owner_generation=i.owner_generation AND p.credential_generation=i.credential_generation
    JOIN tag_record_catalogs catalog ON catalog.id=i.catalog_id AND catalog.approved_at IS NOT NULL
    JOIN tag_record_trust trust ON trust.id=catalog.trust_id AND trust.compromised_at IS NULL
  WHERE i.id=NEW.issue_id AND i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.job_id=NEW.job_id
    AND h.org_id=i.org_id AND h.mode=i.mode AND h.job_id=i.job_id AND i.state='signed'
    AND i.issued_at<=NEW.read_at AND i.expires_at>NEW.activated_at AND w.created_at<=NEW.read_at
    AND w.expires_at>NEW.activated_at AND w.state='completed' AND w.tag_id=t.id
    AND j.done_count=1 AND j.state='done' AND a.starts_at<=NEW.read_at AND (a.ends_at IS NULL OR a.ends_at>NEW.activated_at)
    AND p.profile_required=0 AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
    AND p.test_data_quarantined=0 AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer
      WHERE transfer.pass_id=p.id AND transfer.state='pending')
    AND NOT EXISTS(SELECT 1 FROM tag_record_catalogs later WHERE later.trust_id=trust.id
      AND later.approved_at IS NOT NULL AND later.issued_at>catalog.issued_at)
    AND NOT EXISTS(SELECT 1 FROM tag_record_trust later WHERE later.org_id=trust.org_id
      AND later.audience=trust.audience AND later.profile=trust.profile AND later.epoch>trust.epoch AND later.approved_at IS NOT NULL)
)
BEGIN SELECT RAISE(ABORT,'record activation unavailable'); END;
CREATE TRIGGER tag_record_activation_transition BEFORE UPDATE ON tag_record_activations
WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.issue_id<>OLD.issue_id
  OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.job_id<>OLD.job_id
  OR NEW.read_at<>OLD.read_at OR NEW.activated_at<>OLD.activated_at
BEGIN SELECT RAISE(ABORT,'record activation immutable'); END;
