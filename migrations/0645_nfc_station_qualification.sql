-- Qualification observations are Test evidence only. They do not commission inventory or enable a reader.
CREATE TABLE carrier_station_evidence (
  id TEXT PRIMARY KEY NOT NULL,
  job_id TEXT NOT NULL UNIQUE REFERENCES carrier_programs(id) ON DELETE CASCADE,
  issuer_ref TEXT NOT NULL,
  lot_ref TEXT NOT NULL,
  station_ref TEXT NOT NULL,
  operator_ref TEXT NOT NULL,
  reader_model TEXT NOT NULL CHECK(length(reader_model) BETWEEN 1 AND 64),
  firmware TEXT NOT NULL CHECK(length(firmware) BETWEEN 1 AND 64),
  host TEXT NOT NULL CHECK(length(host) BETWEEN 1 AND 128),
  driver TEXT NOT NULL CHECK(length(driver) BETWEEN 1 AND 64),
  settings_digest TEXT NOT NULL CHECK(length(settings_digest)=64),
  receipt_digest TEXT CHECK(length(receipt_digest)=64),
  proof_digest TEXT NOT NULL CHECK(length(proof_digest)=64),
  source TEXT NOT NULL CHECK(source='simulation'),
  result TEXT NOT NULL CHECK(result IN ('passed','blocked')),
  recorded_at INTEGER NOT NULL,
  CHECK(result='blocked' OR receipt_digest IS NOT NULL),
  UNIQUE(issuer_ref,station_ref,proof_digest)
);
CREATE INDEX carrier_station_model ON carrier_station_evidence(issuer_ref,reader_model,firmware,result);
CREATE TRIGGER carrier_station_proof BEFORE INSERT ON carrier_station_evidence
WHEN NOT EXISTS (
  SELECT 1 FROM carrier_programs p WHERE p.id=NEW.job_id AND p.issuer_ref=NEW.issuer_ref
    AND p.lot_ref=NEW.lot_ref AND p.station_ref=NEW.station_ref AND p.operator_ref=NEW.operator_ref
    AND ((NEW.result='passed' AND p.state='commissioned' AND p.receipt_digest=NEW.receipt_digest)
      OR (NEW.result='blocked' AND p.state IN ('prepared','quarantined','commissioned')
        AND p.receipt_digest IS NEW.receipt_digest))
    AND p.expires_at>NEW.recorded_at AND NOT EXISTS(SELECT 1 FROM carrier_programs successor WHERE successor.prior_job_id=p.id)
)
BEGIN SELECT RAISE(ABORT,'station proof unavailable'); END;
CREATE TRIGGER carrier_station_immutable BEFORE UPDATE ON carrier_station_evidence
BEGIN SELECT RAISE(ABORT,'station evidence immutable'); END;
CREATE TRIGGER carrier_station_no_release BEFORE INSERT ON carrier_environments
WHEN NEW.system='sun' AND EXISTS(SELECT 1 FROM carrier_station_evidence q WHERE q.job_id=NEW.program_id)
BEGIN SELECT RAISE(ABORT,'simulated stock cannot be assigned'); END;
CREATE TRIGGER carrier_station_no_binding BEFORE INSERT ON tag_bindings
WHEN EXISTS(SELECT 1 FROM nfc_tags t JOIN carrier_programs p ON p.target_ref=t.tag_ref AND p.issuer_ref=t.org_id
  WHERE t.id=NEW.tag_id)
BEGIN SELECT RAISE(ABORT,'issuer inventory cannot become a spare'); END;
