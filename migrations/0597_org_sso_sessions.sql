-- Org sign-on: a session may be scoped to one org (`amr = 'org_sso'`, `scope_org_id`). SQLite cannot change a
-- CHECK, so `sessions` is rebuilt with every current column (`auth_time` 0169, `client` 0360) plus the scope; its
-- triggers and indexes are recreated after the rename. Nothing references `sessions` by foreign key.
PRAGMA defer_foreign_keys = ON;
CREATE TABLE sessions_new (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  amr TEXT NOT NULL CHECK (amr IN ('oidc', 'magic_link', 'breakglass', 'org_sso')),
  roles TEXT NOT NULL DEFAULT '["user"]' CHECK (json_valid(roles)),
  csrf_secret TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  ip_prefix TEXT,
  user_agent TEXT,
  auth_time INTEGER,
  client TEXT NOT NULL DEFAULT 'web' CHECK (client IN ('web', 'app')),
  scope_org_id TEXT REFERENCES orgs (id),
  CHECK ((amr = 'org_sso') = (scope_org_id IS NOT NULL)),
  CHECK (amr <> 'org_sso' OR roles = '["user"]')
);
INSERT INTO sessions_new (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at,
  expires_at, revoked_at, ip_prefix, user_agent, auth_time, client)
SELECT id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at,
  expires_at, revoked_at, ip_prefix, user_agent, auth_time, client FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;

CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);
CREATE INDEX org_sso_sessions_by_org ON sessions (scope_org_id, user_id) WHERE scope_org_id IS NOT NULL;

CREATE TRIGGER sessions_csrf_secret_immutable BEFORE UPDATE OF csrf_secret ON sessions
BEGIN
  SELECT RAISE(ABORT, 'session csrf secret is immutable');
END;
CREATE TRIGGER sessions_retire_id AFTER DELETE ON sessions
BEGIN
  INSERT INTO retired_session_ids (id_hash) VALUES (OLD.id_hash);
END;
CREATE TRIGGER sessions_no_replace BEFORE INSERT ON sessions
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM sessions WHERE id_hash = NEW.id_hash)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: sessions.id_hash') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM retired_session_ids WHERE id_hash = NEW.id_hash)
    THEN RAISE(ABORT, 'session ID is retired') END;
END;
CREATE TRIGGER sessions_authority_immutable BEFORE UPDATE ON sessions
WHEN NEW.id_hash IS NOT OLD.id_hash OR NEW.user_id IS NOT OLD.user_id
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.roles IS NOT OLD.roles OR NEW.amr IS NOT OLD.amr OR NEW.auth_time IS NOT OLD.auth_time
  OR NEW.scope_org_id IS NOT OLD.scope_org_id
BEGIN
  SELECT RAISE(ABORT, 'session authority is immutable');
END;

-- A key minted from an org sign-on session belongs to that org: `created_amr` stays NULL (it names Polaris ID,
-- email or break-glass sign-ins) and `created_scope_org` names the org. Set at insert, never changed.
ALTER TABLE api_keys ADD COLUMN created_scope_org TEXT REFERENCES orgs (id);
CREATE INDEX api_keys_created_scope_org ON api_keys (created_scope_org) WHERE created_scope_org IS NOT NULL;
CREATE TRIGGER api_keys_scope_org_insert BEFORE INSERT ON api_keys
WHEN NEW.created_scope_org IS NOT NULL
  AND (NEW.created_scope_org IS NOT NEW.org_id OR NEW.created_amr IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'api key scope org must be its own org and carry no sign-in method'); END;
CREATE TRIGGER api_keys_scope_org_immutable BEFORE UPDATE OF created_scope_org ON api_keys
WHEN NEW.created_scope_org IS NOT OLD.created_scope_org
BEGIN SELECT RAISE(ABORT, 'api key created_scope_org is immutable'); END;
