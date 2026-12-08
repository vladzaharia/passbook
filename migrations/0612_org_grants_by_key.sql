-- Record which API key added a member (invitation) or set a member's roles, so a key's additions can be listed and
-- removed when it is revoked. Null for every earlier row and for anything a person did. Never changes after insert.
ALTER TABLE org_invitations ADD COLUMN created_by_key TEXT REFERENCES api_keys(id);
ALTER TABLE org_memberships ADD COLUMN granted_by_key TEXT REFERENCES api_keys(id);
CREATE INDEX org_invitations_created_by_key ON org_invitations(created_by_key);
CREATE INDEX org_memberships_granted_by_key ON org_memberships(granted_by_key);

DROP TRIGGER org_memberships_immutable;
DROP TRIGGER org_invitations_immutable;

CREATE TRIGGER org_memberships_immutable BEFORE UPDATE ON org_memberships
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.user_id IS NOT OLD.user_id
  OR NEW.invitation_id IS NOT OLD.invitation_id OR NEW.roles IS NOT OLD.roles OR NEW.created_at IS NOT OLD.created_at
  OR NEW.joined_at IS NOT OLD.joined_at OR NEW.granted_by_key IS NOT OLD.granted_by_key
  OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
BEGIN SELECT RAISE(ABORT, 'immutable membership'); END;

CREATE TRIGGER org_invitations_immutable BEFORE UPDATE ON org_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.email IS NOT OLD.email
  OR NEW.roles IS NOT OLD.roles OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.created_by_key IS NOT OLD.created_by_key
  OR OLD.revoked_at IS NOT NULL OR OLD.accepted_at IS NOT NULL
  OR (NEW.revoked_at IS NULL AND NEW.accepted_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'immutable invitation'); END;
