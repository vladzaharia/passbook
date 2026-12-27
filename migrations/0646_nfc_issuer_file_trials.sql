-- A private Test trial consumes a designated simulated slot before any write.
CREATE TABLE carrier_issuer_file_trials (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES carrier_station_evidence(job_id) ON DELETE CASCADE,
  issuer_ref TEXT NOT NULL,
  record_id TEXT NOT NULL CHECK(length(record_id)=64),
  image_digest TEXT NOT NULL CHECK(length(image_digest)=64),
  source TEXT NOT NULL CHECK(source='simulation'),
  state TEXT NOT NULL CHECK(state IN ('pending','verified','blocked')),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  counter INTEGER CHECK(counter BETWEEN 1 AND 16777215),
  CHECK((state='verified')=(counter IS NOT NULL)),
  CHECK((state='pending')=(ended_at IS NULL)),
  CHECK(ended_at IS NULL OR ended_at>=started_at)
);
CREATE TRIGGER issuer_file_trial_begin BEFORE INSERT ON carrier_issuer_file_trials
WHEN NEW.state<>'pending' OR NOT EXISTS(
  SELECT 1 FROM carrier_station_evidence station JOIN carrier_programs job ON job.id=station.job_id
  WHERE station.job_id=NEW.job_id AND station.issuer_ref=NEW.issuer_ref AND station.result='passed'
    AND job.state='commissioned' AND job.expires_at>NEW.started_at AND job.slug NOT GLOB 'pb-*'
    AND NOT EXISTS(SELECT 1 FROM carrier_programs next WHERE next.prior_job_id=job.id)
    AND NOT EXISTS(SELECT 1 FROM carrier_station_evidence blocked
      WHERE blocked.issuer_ref=station.issuer_ref AND blocked.reader_model=station.reader_model AND blocked.result='blocked')
    AND NOT EXISTS(SELECT 1 FROM carrier_environments e WHERE e.program_id=job.id)
)
BEGIN SELECT RAISE(ABORT,'issuer file trial unavailable'); END;
CREATE TRIGGER issuer_file_trial_transition BEFORE UPDATE ON carrier_issuer_file_trials
WHEN NEW.job_id<>OLD.job_id OR NEW.record_id<>OLD.record_id OR NEW.issuer_ref<>OLD.issuer_ref
  OR NEW.source<>OLD.source OR NEW.image_digest<>OLD.image_digest OR NEW.started_at<>OLD.started_at
  OR OLD.state<>'pending' OR NEW.state NOT IN ('verified','blocked')
  OR (NEW.state='verified' AND NOT EXISTS(
    SELECT 1 FROM carrier_programs job JOIN carrier_station_evidence station ON station.job_id=job.id
    WHERE job.id=NEW.job_id AND job.state='commissioned' AND job.expires_at>NEW.ended_at
      AND job.counter<NEW.counter AND station.result='passed'
      AND NOT EXISTS(SELECT 1 FROM carrier_programs next WHERE next.prior_job_id=job.id)
      AND NOT EXISTS(SELECT 1 FROM carrier_station_evidence blocked
        WHERE blocked.issuer_ref=station.issuer_ref AND blocked.reader_model=station.reader_model AND blocked.result='blocked')
  ))
BEGIN SELECT RAISE(ABORT,'issuer file trial changed'); END;
