-- Beta Access (access-roles R8): `beta` joins the roles of `platform_role_grants`. The table is rebuilt with the CHECK
-- widened (rows copied to _keep_*, dropped, recreated, restored, triggers recreated word for word from 0497 after the
-- rows, so the dirty marks stay off the copied history). Nothing references it by a foreign key.

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_platform_role_grants AS SELECT * FROM platform_role_grants;
DROP TABLE platform_role_grants;

CREATE TABLE platform_role_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('developer', 'support', 'personal', 'platform_admin', 'beta')),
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
