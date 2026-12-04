-- PassBook platform admin needs a grant (admin allowlist, PM2): `platform_admin` joins the roles of
-- `platform_role_grants`. The table is rebuilt with the CHECK widened (rows copied to _keep_*, dropped, recreated,
-- restored, triggers recreated word for word from 0356 after the rows, so the dirty marks stay off the copied history).
-- Nothing references it by a foreign key. Then every admin today gets a live grant, so none loses admin at deploy:
-- an active user with a `pocketid` identity whose `users.last_roles` names admin or whose stored identity groups name an admin group. The table has no reason column:
-- the seed rows are told apart by their id (`seed-admin-<user id>`) and are granted by the user themselves.

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_platform_role_grants AS SELECT * FROM platform_role_grants;
DROP TABLE platform_role_grants;

CREATE TABLE platform_role_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('developer', 'support', 'personal', 'platform_admin')),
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

INSERT INTO platform_role_grants SELECT * FROM _keep_platform_role_grants;
DROP TABLE _keep_platform_role_grants;

-- A person is an admin today when their last Polaris ID sign-in had admin (`last_roles`), or when the groups that
-- sign-in stored (`auth_identities.groups`, written only by an OIDC sign-in) name a platform admin group: an email-link
-- sign-in rewrites `last_roles` to ["user"] and must not cost the owner admin. A migration cannot read env, so the two
-- names are the configured OIDC_PLATFORM_ADMIN_GROUP values on 2026-12-03.
INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at)
SELECT 'seed-admin-' || u.id, u.id, 'platform_admin', u.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM users u
WHERE u.status = 'active'
  AND EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id = u.id AND a.provider = 'pocketid')
  AND (
    (json_valid(u.last_roles) AND EXISTS (SELECT 1 FROM json_each(u.last_roles) r WHERE r.value = 'admin'))
    OR EXISTS (
      SELECT 1 FROM auth_identities a
      WHERE a.user_id = u.id AND a.provider = 'pocketid' AND json_valid(a.groups)
        AND EXISTS (SELECT 1 FROM json_each(a.groups) g WHERE g.value IN ('wallet_admins', 'passbook_platform_admins'))
    )
  );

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
-- rebuild:end
