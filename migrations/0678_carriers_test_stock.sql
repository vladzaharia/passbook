-- The private issuer must declare Test stock before commissioning. Legacy jobs never become Test stock.
ALTER TABLE carrier_programs ADD COLUMN test_stock INTEGER NOT NULL DEFAULT 0 CHECK(test_stock IN (0,1));
CREATE TRIGGER carrier_program_stock_scope BEFORE UPDATE OF test_stock ON carrier_programs
WHEN NEW.test_stock <> OLD.test_stock
BEGIN SELECT RAISE(ABORT,'issuer stock scope is immutable'); END;
CREATE TRIGGER carrier_program_stock_successor BEFORE INSERT ON carrier_programs
WHEN NEW.prior_job_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM carrier_programs previous WHERE previous.id=NEW.prior_job_id AND previous.test_stock=NEW.test_stock)
BEGIN SELECT RAISE(ABORT,'issuer stock scope changed'); END;

-- Recheck current publication at selection, handoff and claim. The programming lease expires
-- after publication, but a stale key, superseded program or retired card cannot be handed out.
CREATE VIEW carrier_stock_candidates AS
SELECT e.id AS credential_id,e.org_id,e.mode,e.carrier_id
FROM carrier_environments e JOIN carriers c ON c.id=e.carrier_id AND c.org_id=e.org_id AND c.mode=e.mode
JOIN nfc_tags t ON t.id=e.tag_id AND t.org_id=e.org_id AND t.mode=e.mode AND t.system=e.system
WHERE c.custody_state='commissioned' AND e.state='commissioned' AND t.status='active' AND t.lost_at IS NULL
  AND t.tag_ref=c.inventory_ref AND NOT EXISTS(SELECT 1 FROM tag_bindings b WHERE b.tag_id=t.id AND b.ended_at IS NULL)
  AND (e.system='uid' OR EXISTS(
    SELECT 1 FROM carrier_programs job
    JOIN nfc_tag_sun proof ON proof.tag_id=t.id AND proof.keyset_id=job.keyset_ref AND proof.key_version=job.key_version
    JOIN nfc_tag_keysets k ON k.id=proof.keyset_id AND k.org_id=e.org_id AND k.mode=e.mode
      AND k.slug=job.slug AND k.disabled_at IS NULL AND k.per_tag=1 AND k.page_keying=0
    JOIN nfc_tag_keys v ON v.keyset_id=k.id AND v.version=proof.key_version AND v.state='active'
    WHERE job.id=e.program_id AND job.issuer_ref=e.org_id AND job.lot_ref=c.lot_id AND job.target_ref=t.tag_ref
      AND job.test_stock=1 AND job.state='commissioned' AND job.receipt_digest IS NOT NULL
      AND proof.uid_fixed=1 AND proof.kek_version IS NOT NULL AND proof.ctr>=job.counter
      AND NOT EXISTS(SELECT 1 FROM carrier_programs next WHERE next.prior_job_id=job.id)
      AND NOT EXISTS(SELECT 1 FROM carrier_station_evidence report WHERE report.job_id=job.id)
  ));
