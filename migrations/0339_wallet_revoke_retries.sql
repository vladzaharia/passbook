-- D10c-01: the stranded-revoke sweep's own schedule. One row per instance, for the lifecycle generation of
-- the revoke being re-requested. `attempts` is the number of re-requests made; it keys each one, so every
-- round writes a new operation. `next_at` moves on every attempt, whatever the outcome. `stopped_at` is set
-- once the sweep gives up; the instance stays `revoking`, so the health view still counts it.
CREATE TABLE wallet_revoke_retries (
  instance_id TEXT PRIMARY KEY REFERENCES wallet_provider_instances(id) ON DELETE CASCADE,
  lifecycle_generation INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts > 0),
  next_at INTEGER NOT NULL,
  stopped_at INTEGER
);
CREATE INDEX wallet_revoke_retries_next ON wallet_revoke_retries(next_at) WHERE stopped_at IS NULL;
