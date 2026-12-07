-- W3: a platform invitation brings many orgs. The first stays in `org_invitation_id` / `new_org` (the old single-org
-- shape), `org_staff` says whether it also links the person as scan staff; the rest are a JSON array in `more_orgs`:
-- `{mode:'existing',invitationId,orgId,name,roles,staff}` or `{mode:'new',name,slug,preset,staff}`. The immutable
-- trigger is recreated exactly as 0560 left it, with the two new columns added.
ALTER TABLE platform_invitations ADD COLUMN org_staff INTEGER NOT NULL DEFAULT 0 CHECK (org_staff IN (0, 1));
ALTER TABLE platform_invitations ADD COLUMN more_orgs TEXT CHECK (more_orgs IS NULL OR json_valid(more_orgs));
DROP TRIGGER platform_invitations_immutable;
CREATE TRIGGER platform_invitations_immutable BEFORE UPDATE ON platform_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.groups IS NOT OLD.groups OR NEW.developer IS NOT OLD.developer OR NEW.personal IS NOT OLD.personal
  OR NEW.platform_admin IS NOT OLD.platform_admin
  OR NEW.name IS NOT OLD.name OR NEW.support IS NOT OLD.support
  OR NEW.org_invitation_id IS NOT OLD.org_invitation_id OR NEW.new_org IS NOT OLD.new_org
  OR NEW.org_staff IS NOT OLD.org_staff OR NEW.more_orgs IS NOT OLD.more_orgs
  OR NEW.created_by_user IS NOT OLD.created_by_user OR NEW.created_by_key IS NOT OLD.created_by_key
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.claim_until < OLD.claim_until
  OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS NOT OLD.accepted_at)
  OR (OLD.accepted_subject IS NOT NULL AND NEW.accepted_subject IS NOT OLD.accepted_subject)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_org_id IS NOT OLD.accepted_org_id)
  OR (OLD.swept_at IS NOT NULL AND NEW.swept_at IS NOT OLD.swept_at)
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
