-- restates authority_grants: a later migration that restates it must carry `org_mode.scan.staff.holder_badge_pin` and `org_mode.pass.badge_takeover`.
-- An Apple device may hold the badge takeover purpose (BL14): a registration that displaces a staff badge's other
-- devices records them through the device's grant. Rebuilt like 0484, whose definition and triggers this restates.
CREATE TABLE _keep_authority_grants AS SELECT * FROM authority_grants;
DROP TABLE authority_grants;
CREATE TABLE authority_grants (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('org', 'org_mode', 'platform')),
  org_id TEXT,
  mode TEXT,
  principal TEXT NOT NULL,
  purpose TEXT NOT NULL,
  target_id TEXT,
  denied TEXT,
  created_at INTEGER NOT NULL,
  leak_guard TEXT NOT NULL REFERENCES authority_grant_leaks(id) DEFERRABLE INITIALLY DEFERRED,
  limit_key TEXT,
  CHECK ((scope = 'platform' AND org_id IS NULL AND mode IS NULL)
      OR (scope = 'org' AND org_id IS NOT NULL AND mode IS NULL)
      OR (scope = 'org_mode' AND org_id IS NOT NULL AND mode IN ('live', 'test'))),
  CHECK (purpose GLOB scope || '.*'),
  CHECK (leak_guard = id),
  CHECK (purpose NOT GLOB '*.connection.*' OR IFNULL(mode, '') = 'live'),
  CHECK (principal NOT GLOB 'system:*' OR purpose GLOB '*.job.*'),
  CHECK (principal NOT GLOB 'holder:*' OR purpose IN ('org_mode.pass.holder_remove', 'org_mode.pass.holder_attach', 'org_mode.nfc.tag.holder_lost', 'org_mode.scan.staff.holder_badge_pin')),
  CHECK (principal NOT GLOB 'device:*' OR purpose IN ('org_mode.pass.personalize', 'org_mode.pass.badge_takeover')),
  CHECK (principal NOT GLOB 'link:*' OR purpose = 'org_mode.pass.holder_print'),
  CHECK (principal GLOB 'holder:*' OR principal GLOB 'device:*' OR principal GLOB 'link:*'
    OR purpose NOT IN ('org_mode.pass.holder_remove', 'org_mode.pass.holder_attach', 'org_mode.pass.personalize', 'org_mode.nfc.tag.holder_lost', 'org_mode.pass.holder_print', 'org_mode.scan.staff.holder_badge_pin', 'org_mode.pass.badge_takeover'))
);
INSERT INTO authority_grants (id, scope, org_id, mode, principal, purpose, target_id, denied, created_at, leak_guard, limit_key)
  SELECT id, scope, org_id, mode, principal, purpose, target_id, denied, created_at, leak_guard, limit_key FROM _keep_authority_grants;
DROP TABLE _keep_authority_grants;
CREATE INDEX authority_grants_leak_guard ON authority_grants(leak_guard);
CREATE TRIGGER authority_grants_deny BEFORE INSERT ON authority_grants WHEN NEW.denied IS NOT NULL
BEGIN SELECT CASE NEW.denied
  WHEN 'org' THEN RAISE(ABORT, 'authority_denied:org') WHEN 'actor' THEN RAISE(ABORT, 'authority_denied:actor')
  WHEN 'staff' THEN RAISE(ABORT, 'authority_denied:staff')
  WHEN 'config' THEN RAISE(ABORT, 'authority_denied:config') WHEN 'lineage' THEN RAISE(ABORT, 'authority_denied:lineage')
  WHEN 'stale' THEN RAISE(ABORT, 'authority_denied:stale') WHEN 'release' THEN RAISE(ABORT, 'authority_denied:release')
  WHEN 'retention' THEN RAISE(ABORT, 'authority_denied:retention') WHEN 'proof' THEN RAISE(ABORT, 'authority_denied:proof')
  WHEN 'entitlement' THEN RAISE(ABORT, 'authority_denied:entitlement') WHEN 'limit' THEN RAISE(ABORT, 'authority_denied:limit')
  ELSE RAISE(ABORT, 'authority_denied:other') END; END;
CREATE TRIGGER authority_grants_immutable BEFORE UPDATE ON authority_grants
BEGIN SELECT RAISE(ABORT, 'authority grant is immutable'); END;
CREATE TRIGGER authority_grants_wallet_platform_only BEFORE INSERT ON authority_grants
WHEN NEW.purpose IN ('org_mode.wallet.enrolment_hold', 'org_mode.wallet.enrolment_release',
    'org_mode.wallet.migration_resolve') AND NEW.principal NOT GLOB 'platform:*'
BEGIN SELECT RAISE(ABORT, 'wallet platform purposes are held by a platform admin'); END;
CREATE TRIGGER authority_grants_wallet_jobs_system_only BEFORE INSERT ON authority_grants
WHEN NEW.purpose GLOB 'org_mode.job.wallet.*' AND NEW.principal NOT GLOB 'system:*'
BEGIN SELECT RAISE(ABORT, 'wallet job purposes are held by the system'); END;
CREATE TRIGGER authority_grants_developer_no_live BEFORE INSERT ON authority_grants
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
