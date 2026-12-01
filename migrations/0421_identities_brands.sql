-- MI-1: Apple runs per brand. brand_id NULL means the organization itself (the default brand).
ALTER TABLE signing_identities ADD COLUMN brand_id TEXT REFERENCES brands (id);
ALTER TABLE signing_identities ADD COLUMN retired_at INTEGER;
ALTER TABLE signing_identities ADD COLUMN dormant_at INTEGER; -- set once, when the planner first finds a retired identity dormant
ALTER TABLE identity_handles ADD COLUMN brand_id TEXT; -- no foreign key, like org_id: the reservation outlives its owner

-- Dedupe before the unique index: an org that holds more than one managed row keeps the one managedIdentityOf
-- picks (the org's default, then issued, then oldest, then id). Its open provision runs are cancelled, the other rows retired.
UPDATE identity_runs
SET state = 'cancelled', error_code = 'MIGRATION_0314', waiting_for = NULL, finished_at = updated_at
WHERE provider = 'apple' AND kind = 'provision' AND state IN ('queued', 'running', 'waiting')
  AND org_id IN (
    SELECT org_id FROM signing_identities WHERE provenance = 'managed' AND org_id IS NOT NULL
    GROUP BY org_id HAVING COUNT(*) > 1
  );
UPDATE signing_identities
SET retired_at = created_at, issuing = 0
WHERE provenance = 'managed' AND org_id IS NOT NULL
  AND id != (
    SELECT k.id FROM signing_identities k
    WHERE k.org_id = signing_identities.org_id AND k.provenance = 'managed'
    ORDER BY k.id = (SELECT o.default_identity_id FROM orgs o WHERE o.id = k.org_id) DESC, k.cert_pem IS NULL, k.created_at, k.id LIMIT 1
  );

CREATE UNIQUE INDEX signing_identities_one_managed
  ON signing_identities (org_id, COALESCE(brand_id, ''))
  WHERE provenance = 'managed' AND retired_at IS NULL;
CREATE INDEX signing_identities_brand ON signing_identities (brand_id) WHERE brand_id IS NOT NULL;

CREATE TRIGGER signing_identities_brand_org_insert BEFORE INSERT ON signing_identities
WHEN NEW.brand_id IS NOT NULL
  AND (NEW.org_id IS NULL OR NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id))
BEGIN SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH'); END;
CREATE TRIGGER signing_identities_brand_fixed BEFORE UPDATE OF brand_id ON signing_identities
WHEN OLD.brand_id IS NOT NULL AND NEW.brand_id IS NOT OLD.brand_id
BEGIN SELECT RAISE(ABORT, 'IDENTITY_BRAND_FIXED'); END;
CREATE TRIGGER signing_identities_retired_once BEFORE UPDATE OF retired_at ON signing_identities
WHEN OLD.retired_at IS NOT NULL AND NEW.retired_at IS NOT OLD.retired_at
BEGIN SELECT RAISE(ABORT, 'IDENTITY_RETIRED'); END;
CREATE TRIGGER signing_identities_retired_closed BEFORE UPDATE OF issuing, retired_at ON signing_identities
WHEN NEW.issuing = 1 AND NEW.retired_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'IDENTITY_RETIRED'); END;
CREATE TRIGGER signing_identities_retired_insert BEFORE INSERT ON signing_identities
WHEN NEW.issuing = 1 AND NEW.retired_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'IDENTITY_RETIRED'); END;

-- identity_runs: 'brand' joins the target_type CHECK and brand_id is added (lease_until, the four indexes and the
-- developer trigger are kept). tools/identity-runs-rebuild.test.ts diffs the schema across this block.
-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_identity_runs AS SELECT * FROM identity_runs;
DROP TABLE identity_runs;
CREATE TABLE identity_runs (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES orgs (id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'samsung')),
  mode TEXT CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('provision', 'rotate', 'revoke', 'adopt', 'cards')),
  target_type TEXT NOT NULL CHECK (target_type IN ('identity', 'wallet_credential', 'org', 'brand')),
  target_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled')),
  step TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  waiting_for TEXT,
  csr_pubkey_sha256 TEXT,
  external_ref TEXT CHECK (external_ref IS NULL OR json_valid(external_ref)),
  error_code TEXT,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  lease_until INTEGER,
  brand_id TEXT REFERENCES brands (id)
);
INSERT INTO identity_runs (id, org_id, provider, mode, kind, target_type, target_id, state, step, attempt, waiting_for,
    csr_pubkey_sha256, external_ref, error_code, created_by, created_at, updated_at, finished_at, lease_until)
  SELECT id, org_id, provider, mode, kind, target_type, target_id, state, step, attempt, waiting_for,
    csr_pubkey_sha256, external_ref, error_code, created_by, created_at, updated_at, finished_at, lease_until
  FROM _keep_identity_runs;
DROP TABLE _keep_identity_runs;
CREATE UNIQUE INDEX identity_runs_one_open ON identity_runs (target_type, target_id, kind)
  WHERE state IN ('queued', 'running', 'waiting');
CREATE INDEX identity_runs_org ON identity_runs (org_id, created_at);
CREATE INDEX identity_runs_target ON identity_runs (target_type, target_id, created_at);
CREATE INDEX identity_runs_created_by ON identity_runs (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX identity_runs_brand ON identity_runs (brand_id) WHERE brand_id IS NOT NULL;
CREATE TRIGGER identity_runs_developer_no_live BEFORE INSERT ON identity_runs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live identity run'); END;
-- rebuild:end
CREATE TRIGGER identity_runs_brand_org_insert BEFORE INSERT ON identity_runs
WHEN NEW.brand_id IS NOT NULL
  AND (NEW.org_id IS NULL OR NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id))
BEGIN SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH'); END;
