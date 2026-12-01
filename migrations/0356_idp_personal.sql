-- Personal org role (personal-group design, P2): the Polaris ID role `personal` beside `support`.
-- `platform_role_grants`, `idp_target_state` and `idp_drift` carry the role in a CHECK, so each is rebuilt with it
-- widened: rows copied to _keep_*, the table dropped (its indexes and triggers go with it), recreated, restored,
-- then every trigger recreated word for word from 0218 after the rows, so the dirty marks and the insert guards
-- stay off the copied history. None of the three is referenced by a foreign key. `idp_groups` and its two children
-- are not rebuilt: the reserved key `personal` is a trigger, with the same refusal as the CHECK on the other role keys.
-- `platform_invitations` gains `personal` by ADD COLUMN and its immutable trigger is recreated to cover it.

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_platform_role_grants AS SELECT * FROM platform_role_grants;
CREATE TABLE _keep_idp_target_state AS SELECT * FROM idp_target_state;
CREATE TABLE _keep_idp_drift AS SELECT * FROM idp_drift;
DROP TABLE platform_role_grants;
DROP TABLE idp_target_state;
DROP TABLE idp_drift;

CREATE TABLE platform_role_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('developer', 'support', 'personal')),
  granted_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT REFERENCES users(id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX platform_role_grants_live ON platform_role_grants(user_id, role) WHERE revoked_at IS NULL;
CREATE INDEX platform_role_grants_user ON platform_role_grants(user_id);
CREATE INDEX platform_role_grants_revoked_by ON platform_role_grants(revoked_by);
CREATE INDEX platform_role_grants_granted_by ON platform_role_grants(granted_by);

CREATE TABLE idp_target_state (
  subject TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('console', 'developer', 'support', 'personal')
    OR (target GLOB 'g:[a-z]*' AND substr(target, 3) NOT GLOB '*[^a-z0-9_]*' AND length(target) BETWEEN 4 AND 42)),
  user_id TEXT REFERENCES users(id),
  observed INTEGER CHECK (observed IN (0, 1)),
  presence TEXT NOT NULL DEFAULT 'none' CHECK (presence IN ('none', 'passbook', 'external')),
  held_at INTEGER,
  applied_at INTEGER,
  observed_at INTEGER,
  error_code TEXT,
  PRIMARY KEY (subject, target)
);
CREATE INDEX idp_target_state_user ON idp_target_state(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idp_target_state_held ON idp_target_state(target) WHERE held_at IS NOT NULL;

CREATE TABLE idp_drift (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  subject TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('console', 'developer', 'support', 'personal')
    OR (target GLOB 'g:[a-z]*' AND substr(target, 3) NOT GLOB '*[^a-z0-9_]*' AND length(target) BETWEEN 4 AND 42)),
  kind TEXT NOT NULL CHECK (kind IN ('missing', 'unexpected', 'external_added', 'owner_removed',
    'disabled_in_idp', 'admin_changed', 'unknown_member', 'apply_failed')),
  found_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT,
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
CREATE INDEX idp_drift_open ON idp_drift(found_at) WHERE resolved_at IS NULL;
CREATE INDEX idp_drift_subject ON idp_drift(subject, target) WHERE resolved_at IS NULL;
CREATE INDEX idp_drift_run ON idp_drift(run_id);
CREATE INDEX idp_drift_user ON idp_drift(user_id);

INSERT INTO platform_role_grants SELECT * FROM _keep_platform_role_grants;
INSERT INTO idp_target_state SELECT * FROM _keep_idp_target_state;
INSERT INTO idp_drift SELECT * FROM _keep_idp_drift;
DROP TABLE _keep_platform_role_grants;
DROP TABLE _keep_idp_target_state;
DROP TABLE _keep_idp_drift;

CREATE TRIGGER platform_role_grants_immutable BEFORE UPDATE ON platform_role_grants
WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.role IS NOT OLD.role
  OR NEW.granted_by IS NOT OLD.granted_by OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS NOT OLD.revoked_at OR NEW.revoked_by IS NOT OLD.revoked_by))
BEGIN SELECT RAISE(ABORT, 'immutable platform role grant'); END;
CREATE TRIGGER platform_role_grants_no_delete BEFORE DELETE ON platform_role_grants
BEGIN SELECT RAISE(ABORT, 'immutable platform role grant'); END;
CREATE TRIGGER platform_role_grants_no_replace BEFORE INSERT ON platform_role_grants
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_role_grants WHERE id = NEW.id)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: platform_role_grants.id') END;
  SELECT CASE WHEN NEW.revoked_at IS NULL AND EXISTS (SELECT 1 FROM platform_role_grants
      WHERE user_id = NEW.user_id AND role = NEW.role AND revoked_at IS NULL)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: platform_role_grants.user_id, platform_role_grants.role') END;
END;
CREATE TRIGGER idp_dirty_role_grant_added AFTER INSERT ON platform_role_grants
BEGIN
  INSERT INTO idp_dirty (subject) SELECT a.subject FROM auth_identities a WHERE a.provider = 'pocketid' AND a.user_id = NEW.user_id
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;
CREATE TRIGGER idp_dirty_role_grant_revoked AFTER UPDATE OF revoked_at ON platform_role_grants
WHEN NEW.revoked_at IS NOT OLD.revoked_at
BEGIN
  INSERT INTO idp_dirty (subject) SELECT a.subject FROM auth_identities a WHERE a.provider = 'pocketid' AND a.user_id = NEW.user_id
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;

CREATE TRIGGER idp_drift_immutable BEFORE UPDATE ON idp_drift
WHEN NEW.id IS NOT OLD.id OR NEW.run_id IS NOT OLD.run_id OR NEW.user_id IS NOT OLD.user_id
  OR NEW.subject IS NOT OLD.subject OR NEW.target IS NOT OLD.target OR NEW.kind IS NOT OLD.kind
  OR NEW.found_at IS NOT OLD.found_at
  OR (OLD.resolved_at IS NOT NULL AND (NEW.resolved_at IS NOT OLD.resolved_at OR NEW.resolution IS NOT OLD.resolution))
BEGIN SELECT RAISE(ABORT, 'immutable drift'); END;
CREATE TRIGGER idp_drift_no_delete BEFORE DELETE ON idp_drift
BEGIN SELECT RAISE(ABORT, 'immutable drift'); END;
CREATE TRIGGER idp_drift_no_replace BEFORE INSERT ON idp_drift
WHEN EXISTS (SELECT 1 FROM idp_drift WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: idp_drift.id'); END;
-- rebuild:end

-- `personal` is a role key like `support`: never a custom or adopted group key. The binding has never been on in
-- production, so no `idp_groups` row with this key exists to handle.
CREATE TRIGGER idp_groups_reserved_personal BEFORE INSERT ON idp_groups
WHEN NEW.key = 'personal'
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: reserved group key'); END;

ALTER TABLE platform_invitations ADD COLUMN personal INTEGER NOT NULL DEFAULT 0
  CHECK (personal IN (0, 1) AND (personal = 0 OR developer = 1));
DROP TRIGGER platform_invitations_immutable;
CREATE TRIGGER platform_invitations_immutable BEFORE UPDATE ON platform_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.groups IS NOT OLD.groups OR NEW.developer IS NOT OLD.developer OR NEW.personal IS NOT OLD.personal
  OR NEW.created_by_user IS NOT OLD.created_by_user OR NEW.created_by_key IS NOT OLD.created_by_key
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.claim_until < OLD.claim_until
  OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS NOT OLD.accepted_at)
  OR (OLD.accepted_subject IS NOT NULL AND NEW.accepted_subject IS NOT OLD.accepted_subject)
  OR (OLD.swept_at IS NOT NULL AND NEW.swept_at IS NOT OLD.swept_at)
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
