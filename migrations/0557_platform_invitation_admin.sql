-- A platform invitation may ask for Platform Admin (R7): granted at the signed-in accept, never sent by a key.
-- `developer` stays 1 on such a row (the "something to grant" check and the sign-in role it needs). The immutable
-- trigger is recreated exactly as 0483 left it, with the new column added.
ALTER TABLE platform_invitations ADD COLUMN platform_admin INTEGER NOT NULL DEFAULT 0
  CHECK (platform_admin IN (0, 1) AND (platform_admin = 0 OR (developer = 1 AND created_by_key IS NULL)));
DROP TRIGGER platform_invitations_immutable;
CREATE TRIGGER platform_invitations_immutable BEFORE UPDATE ON platform_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.groups IS NOT OLD.groups OR NEW.developer IS NOT OLD.developer OR NEW.personal IS NOT OLD.personal
  OR NEW.platform_admin IS NOT OLD.platform_admin
  OR NEW.name IS NOT OLD.name OR NEW.support IS NOT OLD.support
  OR NEW.org_invitation_id IS NOT OLD.org_invitation_id OR NEW.new_org IS NOT OLD.new_org
  OR NEW.created_by_user IS NOT OLD.created_by_user OR NEW.created_by_key IS NOT OLD.created_by_key
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.claim_until < OLD.claim_until
  OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS NOT OLD.accepted_at)
  OR (OLD.accepted_subject IS NOT NULL AND NEW.accepted_subject IS NOT OLD.accepted_subject)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_org_id IS NOT OLD.accepted_org_id)
  OR (OLD.swept_at IS NOT NULL AND NEW.swept_at IS NOT OLD.swept_at)
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
