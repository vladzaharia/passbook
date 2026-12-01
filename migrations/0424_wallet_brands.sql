-- MI-1 (MI1-8a): scope Google enrolment by brand. No behaviour changes: nothing writes brand_id yet, so every
-- row keeps brand_id NULL and the org enrolment stays the only one per (org, mode, provider).
-- wallet_provider_accounts is rebuilt (as 0112 did) because its inline UNIQUE (org_id, mode, provider) must become the
-- brand-aware unique index. Nothing else changes: columns, CHECKs, UNIQUE (id, org_id, mode, provider), the index and
-- every trigger are recreated as they were. Children point at the id, so their checks are deferred until the rows are
-- back. tools/wallet-accounts-rebuild.test.ts diffs the schema across this block.
-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_wallet_provider_accounts AS SELECT * FROM wallet_provider_accounts;
DROP TABLE wallet_provider_accounts;
CREATE TABLE wallet_provider_accounts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  provider TEXT NOT NULL CHECK (provider IN ('google', 'samsung')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (typeof(revision) = 'integer' AND revision >= 0),
  credential_id TEXT,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  hmac_kek_version INTEGER CHECK (hmac_kek_version IS NULL OR hmac_kek_version > 0),
  hmac_iv BLOB,
  hmac_wrapped_dek BLOB,
  hmac_ciphertext BLOB, credential_source_id TEXT REFERENCES wallet_credentials(id), identity_hash TEXT
  CHECK (identity_hash IS NULL OR (length(identity_hash) = 64 AND identity_hash NOT GLOB '*[^0-9a-f]*')), enabled_at INTEGER, enrolment_revision INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(enrolment_revision) = 'integer' AND enrolment_revision >= 0), platform_hold_at INTEGER, platform_hold_reason TEXT, authority_epoch INTEGER NOT NULL DEFAULT 1
  CHECK (typeof(authority_epoch) = 'integer' AND authority_epoch >= 1), projection_backfilled_at INTEGER
  CHECK (projection_backfilled_at IS NULL OR (typeof(projection_backfilled_at) = 'integer' AND projection_backfilled_at >= 0)),
  brand_id TEXT REFERENCES brands(id),
  UNIQUE (id, org_id, mode, provider),
  CHECK ((revision = 0) = (credential_id IS NULL)),
  CHECK ((hmac_kek_version IS NULL) = (hmac_iv IS NULL) AND (hmac_kek_version IS NULL) = (hmac_wrapped_dek IS NULL)
    AND (hmac_kek_version IS NULL) = (hmac_ciphertext IS NULL))
);
INSERT INTO wallet_provider_accounts (id, org_id, mode, provider, revision, credential_id, revoked_at, created_at, updated_at, hmac_kek_version, hmac_iv, hmac_wrapped_dek, hmac_ciphertext, credential_source_id, identity_hash, enabled_at, enrolment_revision, platform_hold_at, platform_hold_reason, authority_epoch, projection_backfilled_at)
  SELECT id, org_id, mode, provider, revision, credential_id, revoked_at, created_at, updated_at, hmac_kek_version, hmac_iv, hmac_wrapped_dek, hmac_ciphertext, credential_source_id, identity_hash, enabled_at, enrolment_revision, platform_hold_at, platform_hold_reason, authority_epoch, projection_backfilled_at
  FROM _keep_wallet_provider_accounts;
DROP TABLE _keep_wallet_provider_accounts;
CREATE UNIQUE INDEX wallet_provider_accounts_scope ON wallet_provider_accounts (org_id, COALESCE(brand_id, ''), mode, provider);
CREATE TRIGGER wallet_provider_dirty_account AFTER UPDATE OF revision ON wallet_provider_accounts
WHEN OLD.revision IS NOT NEW.revision
BEGIN
  INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
  SELECT id, 1 FROM wallet_provider_instances WHERE account_id = NEW.id
  ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0;
END;
CREATE TRIGGER wallet_provider_accounts_hmac_immutable
BEFORE UPDATE OF hmac_kek_version, hmac_iv, hmac_wrapped_dek, hmac_ciphertext ON wallet_provider_accounts
WHEN OLD.hmac_ciphertext IS NOT NULL AND NOT (NEW.hmac_kek_version > OLD.hmac_kek_version
  AND NEW.hmac_wrapped_dek IS NOT OLD.hmac_wrapped_dek AND NEW.hmac_iv IS OLD.hmac_iv
  AND NEW.hmac_ciphertext IS OLD.hmac_ciphertext)
  AND NOT (NEW.hmac_kek_version >= OLD.hmac_kek_version
  AND NEW.hmac_wrapped_dek IS NOT OLD.hmac_wrapped_dek AND NEW.hmac_iv IS NOT OLD.hmac_iv
  AND NEW.hmac_ciphertext IS NOT OLD.hmac_ciphertext AND NEW.hmac_ciphertext IS NOT NULL
  AND EXISTS (SELECT 1 FROM key_reseal_marks m
    WHERE m.place = 'wallet_provider_accounts' AND m.pk = NEW.id AND m.ciphertext = NEW.hmac_ciphertext))
BEGIN SELECT RAISE(ABORT, 'immutable wallet account hmac key'); END;
CREATE TRIGGER wallet_provider_accounts_hmac_fresh
BEFORE UPDATE OF hmac_ciphertext ON wallet_provider_accounts
WHEN OLD.hmac_ciphertext IS NULL AND NEW.hmac_ciphertext IS NOT NULL AND OLD.credential_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM authority_grants g WHERE g.org_id = OLD.org_id AND g.mode = OLD.mode
    AND g.purpose IN ('org_mode.job.wallet.credential_migrate', 'org_mode.wallet.migration_resolve'))
BEGIN SELECT RAISE(ABORT, 'wallet account key needs an enrolment without a legacy envelope'); END;
CREATE INDEX wallet_provider_accounts_source ON wallet_provider_accounts(credential_source_id);
CREATE TRIGGER wallet_provider_accounts_transition
BEFORE UPDATE OF id, org_id, mode, provider, created_at, revision, credential_id, revoked_at ON wallet_provider_accounts
WHEN NOT (OLD.credential_id IS NULL AND NEW.credential_id IS NULL AND NEW.revision = OLD.revision
    AND NEW.id IS OLD.id AND NEW.org_id IS OLD.org_id AND NEW.mode IS OLD.mode
    AND NEW.provider IS OLD.provider AND NEW.created_at IS OLD.created_at
    AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  AND (NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.provider IS NOT OLD.provider OR NEW.created_at IS NOT OLD.created_at
  OR NEW.revision != OLD.revision + 1
  OR NOT EXISTS (
    SELECT 1 FROM wallet_provider_account_events e
    JOIN wallet_provider_credentials c ON c.id = e.credential_id
      AND c.account_id = NEW.id AND c.org_id = NEW.org_id
      AND c.mode = NEW.mode AND c.provider = NEW.provider
    WHERE e.account_id = NEW.id AND e.org_id = NEW.org_id AND e.mode = NEW.mode
      AND e.provider = NEW.provider AND e.revision = NEW.revision
      AND e.credential_id = NEW.credential_id AND e.created_at = NEW.updated_at
      AND ((e.kind = 'configure' AND NEW.credential_id IS NOT OLD.credential_id AND NEW.revoked_at IS NULL)
        OR (e.kind = 'revoke' AND OLD.credential_id IS NOT NULL AND OLD.revoked_at IS NULL
            AND NEW.credential_id = OLD.credential_id
            AND NEW.revoked_at IS NOT NULL AND OLD.enabled_at IS NULL AND NEW.enabled_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM wallet_provider_instances i WHERE i.account_id = OLD.id AND i.lifecycle != 'retired')))
  ))
BEGIN SELECT RAISE(ABORT, 'invalid wallet provider account transition'); END;
CREATE TRIGGER wallet_provider_accounts_audit AFTER UPDATE OF revision ON wallet_provider_accounts
BEGIN
  INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, ip_prefix, detail)
  SELECT e.created_at, e.org_id, 'user', e.actor_id, 'wallet_provider.account_' || e.kind,
    'wallet_provider_account', e.account_id, e.request_id, NULL,
    json_object('mode', e.mode, 'provider', e.provider, 'revision', e.revision)
  FROM wallet_provider_account_events e WHERE e.account_id = NEW.id AND e.revision = NEW.revision;
END;
CREATE TRIGGER wallet_enrolments_insert BEFORE INSERT ON wallet_provider_accounts
WHEN NEW.credential_source_id IS NOT NULL OR NEW.identity_hash IS NOT NULL OR NEW.enabled_at IS NOT NULL
  OR NEW.enrolment_revision != 0 OR NEW.platform_hold_at IS NOT NULL OR NEW.platform_hold_reason IS NOT NULL
  OR NEW.revoked_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'wallet enrolment starts without a source'); END;
CREATE TRIGGER wallet_enrolments_step
BEFORE UPDATE OF credential_source_id, identity_hash, enabled_at, enrolment_revision, platform_hold_at,
  platform_hold_reason ON wallet_provider_accounts
WHEN (NEW.credential_source_id IS NOT OLD.credential_source_id OR NEW.identity_hash IS NOT OLD.identity_hash
    OR NEW.enabled_at IS NOT OLD.enabled_at OR NEW.enrolment_revision IS NOT OLD.enrolment_revision
    OR NEW.platform_hold_at IS NOT OLD.platform_hold_at
    OR NEW.platform_hold_reason IS NOT OLD.platform_hold_reason)
  AND NOT (NEW.enrolment_revision > OLD.enrolment_revision AND EXISTS (
    SELECT 1 FROM wallet_enrolment_events e
    WHERE e.account_id = NEW.id AND e.enrolment_revision = NEW.enrolment_revision
      AND (NEW.enrolment_revision = OLD.enrolment_revision + 1
        OR e.kind IN ('hold', 'release') OR (e.kind = 'disable' AND e.reason = 'source_revoked'))
      AND (NEW.revoked_at IS OLD.revoked_at OR e.kind = 'revoke')
      AND ((e.kind = 'source' AND e.credential_id = NEW.credential_source_id
          AND NEW.credential_source_id IS NOT OLD.credential_source_id AND NEW.enabled_at IS NULL AND OLD.revoked_at IS NULL
          AND NEW.platform_hold_at IS OLD.platform_hold_at
          AND NEW.platform_hold_reason IS OLD.platform_hold_reason)
        OR (e.kind = 'enable' AND OLD.enabled_at IS NULL AND NEW.enabled_at = e.created_at
          AND NEW.credential_source_id IS OLD.credential_source_id AND NEW.identity_hash IS OLD.identity_hash
          AND NEW.platform_hold_at IS OLD.platform_hold_at
          AND NEW.platform_hold_reason IS OLD.platform_hold_reason)
        OR (e.kind = 'disable' AND OLD.enabled_at IS NOT NULL AND NEW.enabled_at IS NULL
          AND NEW.credential_source_id IS OLD.credential_source_id AND NEW.identity_hash IS OLD.identity_hash
          AND NEW.platform_hold_at IS OLD.platform_hold_at
          AND NEW.platform_hold_reason IS OLD.platform_hold_reason)
        OR (e.kind = 'hold' AND OLD.platform_hold_at IS NULL AND NEW.platform_hold_at = e.created_at
          AND NEW.platform_hold_reason IS e.reason AND NEW.enabled_at IS NULL
          AND NEW.credential_source_id IS OLD.credential_source_id AND NEW.identity_hash IS OLD.identity_hash)
        OR (e.kind = 'release' AND OLD.platform_hold_at IS NOT NULL AND NEW.platform_hold_at IS NULL
          AND NEW.platform_hold_reason IS NULL AND NEW.enabled_at IS OLD.enabled_at
          AND NEW.credential_source_id IS OLD.credential_source_id AND NEW.identity_hash IS OLD.identity_hash)
        OR (e.kind = 'revoke' AND OLD.revoked_at IS NULL AND NEW.revoked_at = e.created_at
          AND OLD.enabled_at IS NULL AND NEW.enabled_at IS NULL
          AND NEW.credential_source_id IS OLD.credential_source_id AND NEW.identity_hash IS OLD.identity_hash
          AND NEW.platform_hold_at IS OLD.platform_hold_at
          AND NEW.platform_hold_reason IS OLD.platform_hold_reason))))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment change needs its event'); END;
CREATE TRIGGER wallet_enrolments_revoke_event BEFORE UPDATE OF revoked_at ON wallet_provider_accounts
WHEN OLD.credential_id IS NULL AND NEW.revoked_at IS NOT OLD.revoked_at AND NOT (
  OLD.revoked_at IS NULL AND NEW.enrolment_revision = OLD.enrolment_revision + 1 AND EXISTS (
    SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = NEW.id
      AND e.enrolment_revision = NEW.enrolment_revision AND e.kind = 'revoke' AND e.created_at = NEW.revoked_at))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment revoke needs its event'); END;
CREATE TRIGGER wallet_enrolments_revoke_off BEFORE UPDATE OF revoked_at ON wallet_provider_accounts
WHEN OLD.credential_id IS NULL AND NEW.revoked_at IS NOT OLD.revoked_at
  AND (OLD.enabled_at IS NOT NULL OR NEW.enabled_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'wallet enrolment revoke needs it off'); END;
CREATE TRIGGER wallet_enrolments_revoke_in_use BEFORE UPDATE OF revoked_at ON wallet_provider_accounts
WHEN OLD.credential_id IS NULL AND NEW.revoked_at IS NOT OLD.revoked_at AND EXISTS (
  SELECT 1 FROM wallet_provider_instances i WHERE i.account_id = OLD.id AND i.lifecycle != 'retired')
BEGIN SELECT RAISE(ABORT, 'wallet enrolment is in use'); END;
CREATE TRIGGER wallet_enrolments_identity_follows_source BEFORE UPDATE OF identity_hash ON wallet_provider_accounts
WHEN NEW.identity_hash IS NOT OLD.identity_hash AND NEW.credential_source_id IS OLD.credential_source_id
BEGIN SELECT RAISE(ABORT, 'wallet enrolment identity follows its source'); END;
CREATE TRIGGER wallet_enrolments_source_guard BEFORE UPDATE OF credential_source_id, identity_hash ON wallet_provider_accounts
WHEN NEW.credential_source_id IS NOT OLD.credential_source_id AND NOT EXISTS (
  SELECT 1 FROM wallet_credentials c WHERE c.id = NEW.credential_source_id AND c.revoked_at IS NULL
    AND c.current_version_id IS NOT NULL AND c.mode = NEW.mode AND c.provider = NEW.provider
    AND (c.scope = 'platform' OR c.org_id = NEW.org_id) AND c.identity_hash IS NEW.identity_hash)
BEGIN SELECT RAISE(ABORT, 'wallet enrolment source is unavailable'); END;
CREATE TRIGGER wallet_enrolments_switch_off BEFORE UPDATE OF credential_source_id ON wallet_provider_accounts
WHEN NEW.credential_source_id IS NOT OLD.credential_source_id AND NEW.enabled_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'wallet enrolment source switch turns it off'); END;
CREATE TRIGGER wallet_enrolments_identity_in_use BEFORE UPDATE OF identity_hash ON wallet_provider_accounts
WHEN OLD.identity_hash IS NOT NULL AND NEW.identity_hash IS NOT OLD.identity_hash AND EXISTS (
  SELECT 1 FROM wallet_provider_instances i WHERE i.account_id = NEW.id AND i.lifecycle != 'retired')
BEGIN SELECT RAISE(ABORT, 'wallet enrolment identity change needs retired instances'); END;
CREATE TRIGGER wallet_enrolments_enable_hold BEFORE UPDATE OF enabled_at ON wallet_provider_accounts
WHEN OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND NEW.platform_hold_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'wallet enrolment is held by the platform'); END;
CREATE TRIGGER wallet_enrolments_enable_source BEFORE UPDATE OF enabled_at ON wallet_provider_accounts
WHEN OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND (NEW.revoked_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM wallet_credentials c WHERE c.id = NEW.credential_source_id AND c.revoked_at IS NULL
    AND c.current_version_id IS NOT NULL AND c.mode = NEW.mode AND c.provider = NEW.provider
    AND (c.scope = 'platform' OR c.org_id = NEW.org_id) AND c.identity_hash IS NEW.identity_hash))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment enable needs an active source'); END;
CREATE TRIGGER wallet_enrolments_enable_verified BEFORE UPDATE OF enabled_at ON wallet_provider_accounts
WHEN OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM wallet_credentials c WHERE c.id = NEW.credential_source_id AND c.scope = 'org'
    AND c.verified_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'wallet enrolment enable needs a verified source'); END;
CREATE TRIGGER wallet_enrolments_enable_check BEFORE UPDATE OF enabled_at ON wallet_provider_accounts
WHEN OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM wallet_enrolment_events e
  JOIN wallet_credentials c ON c.id = e.credential_id
  JOIN wallet_credential_checks k ON k.id = e.check_id AND k.credential_id = c.id
    AND k.version_id = c.current_version_id
  WHERE e.account_id = NEW.id AND e.enrolment_revision = NEW.enrolment_revision AND e.kind = 'enable'
    AND e.credential_id = NEW.credential_source_id AND k.ok = 1
    AND k.checked_at >= CAST(unixepoch('subsec') * 1000 AS INTEGER) - 86400000)
BEGIN SELECT RAISE(ABORT, 'wallet enrolment enable needs a fresh credential check'); END;
CREATE TRIGGER wallet_enrolments_enable_round_trip BEFORE UPDATE OF enabled_at ON wallet_provider_accounts
WHEN OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND NEW.mode = 'live' AND NOT EXISTS (
  SELECT 1 FROM wallet_enrolment_events e
  JOIN wallet_provider_accounts t ON t.org_id = NEW.org_id AND t.mode = 'test' AND t.provider = NEW.provider
    AND t.credential_source_id IS NOT NULL
  WHERE e.account_id = NEW.id AND e.enrolment_revision = NEW.enrolment_revision AND e.kind = 'enable'
    AND ((NEW.provider = 'google' AND e.round_trip_kind = 'google_save' AND EXISTS (
        SELECT 1 FROM wallet_google_callback_receipts r WHERE r.id = e.round_trip_id
          AND r.account_id = t.id AND r.org_id = t.org_id AND r.mode = 'test' AND r.event_type = 'save'
          AND r.received_at > COALESCE((SELECT MAX(s.created_at) FROM wallet_enrolment_events s
            WHERE s.account_id = t.id AND s.kind = 'source'), 0)))
      OR (NEW.provider = 'samsung' AND e.round_trip_kind = 'samsung_added' AND EXISTS (
        SELECT 1 FROM wallet_samsung_callback_receipts r WHERE r.id = e.round_trip_id
          AND r.account_id = t.id AND r.org_id = t.org_id AND r.mode = 'test' AND r.event = 'ADDED'
          AND r.received_at > COALESCE((SELECT MAX(s.created_at) FROM wallet_enrolment_events s
            WHERE s.account_id = t.id AND s.kind = 'source'), 0)))))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment enable needs a Test round trip'); END;
CREATE TRIGGER wallet_provider_dirty_enrolment AFTER UPDATE OF enabled_at, credential_source_id ON wallet_provider_accounts
WHEN OLD.enabled_at IS NOT NEW.enabled_at OR OLD.credential_source_id IS NOT NEW.credential_source_id
BEGIN
  INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
  SELECT id, 1 FROM wallet_provider_instances WHERE account_id = NEW.id
  ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0;
END;
CREATE TRIGGER wallet_provider_accounts_authority_epoch
AFTER UPDATE OF revoked_at, identity_hash, credential_id ON wallet_provider_accounts
WHEN NEW.authority_epoch = OLD.authority_epoch AND (
  NEW.revoked_at IS NOT OLD.revoked_at
  OR NEW.identity_hash IS NOT OLD.identity_hash
  OR (NEW.credential_id IS NOT OLD.credential_id AND NOT EXISTS (
    SELECT 1 FROM wallet_provider_credentials n JOIN wallet_provider_credentials o ON o.identity_hash = n.identity_hash
    WHERE n.id = NEW.credential_id AND o.id = OLD.credential_id)))
BEGIN
  UPDATE wallet_provider_accounts SET authority_epoch = authority_epoch + 1 WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER wallet_provider_accounts_authority_epoch_monotonic
BEFORE UPDATE OF authority_epoch ON wallet_provider_accounts
WHEN NEW.authority_epoch < OLD.authority_epoch
BEGIN SELECT RAISE(ABORT, 'epoch_monotonic'); END;
CREATE TRIGGER wallet_provider_accounts_no_delete BEFORE DELETE ON wallet_provider_accounts
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'immutable wallet provider account'); END;
CREATE TRIGGER wallet_provider_accounts_no_replace BEFORE INSERT ON wallet_provider_accounts
WHEN EXISTS (SELECT 1 FROM wallet_provider_accounts existing WHERE existing.id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'provider account identity is immutable'); END;
CREATE TRIGGER wallet_provider_accounts_developer_no_live BEFORE INSERT ON wallet_provider_accounts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER wallet_enrolments_audit AFTER UPDATE OF enrolment_revision ON wallet_provider_accounts
WHEN NEW.enrolment_revision IS NOT OLD.enrolment_revision
BEGIN
  INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, ip_prefix, detail)
  SELECT e.created_at, e.org_id, CASE e.actor_type WHEN 'system' THEN 'system' WHEN 'api_key' THEN 'api_key' ELSE 'user' END, e.actor_id,
    'wallet_provider.enrolment_' || e.kind, 'wallet_provider_account', e.account_id, e.request_id, NULL,
    json_object('mode', e.mode, 'provider', e.provider, 'enrolment_revision', e.enrolment_revision,
      'reason', e.reason, 'actor', e.actor_type)
  FROM wallet_enrolment_events e WHERE e.account_id = NEW.id AND e.enrolment_revision = NEW.enrolment_revision;
END;
CREATE TRIGGER wallet_provider_accounts_no_new_legacy_insert BEFORE INSERT ON wallet_provider_accounts
WHEN NEW.credential_id IS NOT NULL AND NEW.credential_source_id IS NULL
BEGIN SELECT RAISE(ABORT, 'legacy wallet accounts are closed; use an enrolment'); END;
CREATE TRIGGER wallet_provider_accounts_no_new_legacy_update BEFORE UPDATE OF credential_id, credential_source_id ON wallet_provider_accounts
WHEN OLD.credential_id IS NULL AND NEW.credential_id IS NOT NULL AND NEW.credential_source_id IS NULL
BEGIN SELECT RAISE(ABORT, 'legacy wallet accounts are closed; use an enrolment'); END;
-- rebuild:end

-- A brand enrolment belongs to a brand of its own org.
CREATE TRIGGER wallet_provider_accounts_brand_org_insert
BEFORE INSERT ON wallet_provider_accounts
WHEN NEW.brand_id IS NOT NULL AND NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id)
BEGIN
  SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH');
END;
CREATE TRIGGER wallet_provider_accounts_brand_immutable
BEFORE UPDATE OF brand_id ON wallet_provider_accounts
WHEN NEW.brand_id IS NOT OLD.brand_id
BEGIN
  SELECT RAISE(ABORT, 'wallet enrolment brand is immutable');
END;

ALTER TABLE wallet_credentials ADD COLUMN brand_id TEXT REFERENCES brands (id);
ALTER TABLE wallet_credentials ADD COLUMN retired_at INTEGER;
CREATE TRIGGER wallet_credentials_brand_immutable
BEFORE UPDATE OF brand_id ON wallet_credentials
WHEN NEW.brand_id IS NOT OLD.brand_id
BEGIN
  SELECT RAISE(ABORT, 'wallet credential brand is immutable');
END;
CREATE TRIGGER wallet_credentials_retired_once
BEFORE UPDATE OF retired_at ON wallet_credentials
WHEN OLD.retired_at IS NOT NULL AND NEW.retired_at IS NOT OLD.retired_at
BEGIN
  SELECT RAISE(ABORT, 'wallet credential retirement is final');
END;
DROP INDEX wallet_credentials_one_active;
CREATE UNIQUE INDEX wallet_credentials_one_active
  ON wallet_credentials (COALESCE(org_id, ''), COALESCE(brand_id, ''), mode, provider)
  WHERE revoked_at IS NULL;

-- No FK: the org purge keeps issuer rows but deletes brands (as identity_handles.brand_id).
ALTER TABLE wallet_google_issuers ADD COLUMN brand_id TEXT;

CREATE INDEX wallet_provider_accounts_brand ON wallet_provider_accounts (brand_id) WHERE brand_id IS NOT NULL;
CREATE INDEX wallet_credentials_brand ON wallet_credentials (brand_id) WHERE brand_id IS NOT NULL;
CREATE INDEX wallet_google_issuers_brand ON wallet_google_issuers (brand_id) WHERE brand_id IS NOT NULL;
