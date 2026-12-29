-- A restricted commissioning job is authorized up front by the issuer. A job never stores chip keys,
-- raw tag data or station credentials. The separate custody store holds the intended keys and challenges.
CREATE TABLE carrier_programs (
  id TEXT PRIMARY KEY,
  issuer_ref TEXT NOT NULL,
  prior_job_id TEXT REFERENCES carrier_programs(id),
  lot_ref TEXT NOT NULL,
  station_ref TEXT NOT NULL,
  operator_ref TEXT NOT NULL,
  target_ref TEXT NOT NULL CHECK (length(target_ref) = 64),
  keyset_ref TEXT NOT NULL,
  key_version INTEGER NOT NULL CHECK (key_version BETWEEN 1 AND 255),
  slug TEXT NOT NULL,
  lease_digest TEXT NOT NULL CHECK (length(lease_digest) = 64),
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  state TEXT NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'quarantined', 'commissioned', 'revoked')),
  receipt_digest TEXT,
  counter INTEGER CHECK (counter BETWEEN 1 AND 16777215),
  CHECK ((state = 'commissioned') = (receipt_digest IS NOT NULL AND counter IS NOT NULL)),
  CHECK (receipt_digest IS NULL OR length(receipt_digest) = 64)
);

CREATE UNIQUE INDEX carrier_program_target ON carrier_programs(issuer_ref, target_ref)
  WHERE state IN ('prepared', 'quarantined');

CREATE UNIQUE INDEX carrier_program_prior ON carrier_programs(prior_job_id)
  WHERE prior_job_id IS NOT NULL;

CREATE TRIGGER carrier_programs_begin BEFORE INSERT ON carrier_programs
BEGIN
  SELECT RAISE(ABORT, 'carrier_state') WHERE NEW.state <> 'prepared' OR NEW.revision <> 0 OR NEW.attempts <> 0;
  SELECT RAISE(ABORT, 'carrier_prior') WHERE NEW.prior_job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM carrier_programs p WHERE p.id = NEW.prior_job_id AND p.issuer_ref = NEW.issuer_ref
      AND p.target_ref = NEW.target_ref AND p.lot_ref = NEW.lot_ref AND p.key_version < NEW.key_version
      AND p.state = 'commissioned');
  SELECT RAISE(ABORT, 'carrier_prior') WHERE NEW.prior_job_id IS NULL AND EXISTS (
    SELECT 1 FROM carrier_programs p WHERE p.issuer_ref = NEW.issuer_ref AND p.target_ref = NEW.target_ref);
END;

CREATE TRIGGER carrier_programs_transition BEFORE UPDATE ON carrier_programs
BEGIN
  SELECT RAISE(ABORT, 'carrier_scope') WHERE
    NEW.prior_job_id IS NOT OLD.prior_job_id OR NEW.id <> OLD.id OR NEW.issuer_ref <> OLD.issuer_ref OR NEW.lot_ref <> OLD.lot_ref OR
    NEW.station_ref <> OLD.station_ref OR NEW.operator_ref <> OLD.operator_ref OR
    NEW.target_ref <> OLD.target_ref OR NEW.keyset_ref <> OLD.keyset_ref OR
    NEW.key_version <> OLD.key_version OR NEW.slug <> OLD.slug OR
    NEW.lease_digest <> OLD.lease_digest OR NEW.expires_at <> OLD.expires_at;
  SELECT RAISE(ABORT, 'carrier_state') WHERE OLD.state IN ('commissioned', 'revoked')
    OR NEW.state = 'prepared' OR NEW.revision <> OLD.revision + 1
    OR NEW.attempts < OLD.attempts OR NEW.attempts > OLD.attempts + 1
    OR (NEW.state = 'commissioned' AND OLD.state <> 'quarantined');
END;
