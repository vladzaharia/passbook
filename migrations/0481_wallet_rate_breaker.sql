-- Per-credential rate breaker (D10c-02): one project-wide quota event holds back every tenant on the credential.
-- Integer ms; NULL means closed. Written by the operation finish step under its own grant, on the instance row; the
-- breaker of a credential is open while any instance on it has a value in the future.
ALTER TABLE wallet_provider_instances ADD COLUMN rate_limited_until INTEGER;
-- The breaker's EXISTS finds the open instances by this value, not by walking every instance of the credential.
CREATE INDEX IF NOT EXISTS idx_wallet_provider_instances_rate_limited
  ON wallet_provider_instances(rate_limited_until) WHERE rate_limited_until IS NOT NULL;
