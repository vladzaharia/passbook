-- Break-glass for an enforced org: up to two org admins whose Polaris ID session still reaches the org. Each row
-- is dropped when the membership ends or stops being org_admin. A use is the first time a session reached an enforced org this way.
CREATE TABLE org_sso_exemptions (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX org_sso_exemptions_user ON org_sso_exemptions (user_id);

CREATE TRIGGER org_sso_exemptions_limit BEFORE INSERT ON org_sso_exemptions
WHEN (SELECT COUNT(*) FROM org_sso_exemptions WHERE org_id = NEW.org_id) >= 2
BEGIN SELECT RAISE(ABORT, 'exemption limit'); END;

CREATE TRIGGER org_sso_exemptions_admin BEFORE INSERT ON org_sso_exemptions
WHEN NOT EXISTS (
  SELECT 1 FROM org_memberships m
  WHERE m.org_id = NEW.org_id AND m.user_id = NEW.user_id AND m.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM json_each(m.roles) r WHERE r.value = 'org_admin')
)
BEGIN SELECT RAISE(ABORT, 'exemption needs an active org admin'); END;

CREATE TRIGGER org_sso_exemptions_membership AFTER UPDATE ON org_memberships
WHEN NEW.revoked_at IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM json_each(NEW.roles) r WHERE r.value = 'org_admin')
BEGIN DELETE FROM org_sso_exemptions WHERE org_id = NEW.org_id AND user_id = NEW.user_id; END;

CREATE TABLE org_sso_exemption_uses (
  session_id_hash TEXT NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  used_at INTEGER NOT NULL,
  PRIMARY KEY (session_id_hash, org_id)
);
CREATE INDEX org_sso_exemption_uses_org ON org_sso_exemption_uses (org_id);
