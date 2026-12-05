-- R5: a staff row may link to one PassBook user. A revoked (disabled) row holds no live link.
ALTER TABLE scan_staff ADD COLUMN user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX scan_staff_org_user ON scan_staff (org_id, user_id) WHERE user_id IS NOT NULL AND disabled_at IS NULL;
CREATE INDEX scan_staff_user ON scan_staff (user_id) WHERE user_id IS NOT NULL;

-- Link, unlink, disable and delete move what the person should hold in Polaris ID: mark the old and the new user.
CREATE TRIGGER idp_dirty_staff_link AFTER UPDATE OF user_id, disabled_at ON scan_staff
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.disabled_at IS NOT OLD.disabled_at
BEGIN
  INSERT INTO idp_dirty (subject)
  SELECT a.subject FROM auth_identities a
  WHERE a.provider = 'pocketid' AND a.user_id IN (OLD.user_id, NEW.user_id)
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;
CREATE TRIGGER idp_dirty_staff_deleted AFTER DELETE ON scan_staff
WHEN OLD.user_id IS NOT NULL
BEGIN
  INSERT INTO idp_dirty (subject)
  SELECT a.subject FROM auth_identities a WHERE a.provider = 'pocketid' AND a.user_id = OLD.user_id
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;

-- An org status change also moves its linked staff.
DROP TRIGGER idp_dirty_org_status;
CREATE TRIGGER idp_dirty_org_status AFTER UPDATE OF status ON orgs
WHEN NEW.status IS NOT OLD.status
BEGIN
  INSERT INTO idp_dirty (subject)
  SELECT a.subject FROM org_memberships m JOIN auth_identities a ON a.user_id = m.user_id AND a.provider = 'pocketid'
  WHERE m.org_id = NEW.id AND m.revoked_at IS NULL
  UNION
  SELECT a.subject FROM developer_sponsors p JOIN auth_identities a ON a.user_id = p.user_id AND a.provider = 'pocketid'
  WHERE p.org_id = NEW.id AND p.ended_at IS NULL
  UNION
  SELECT a.subject FROM scan_staff s JOIN auth_identities a ON a.user_id = s.user_id AND a.provider = 'pocketid'
  WHERE s.org_id = NEW.id AND s.disabled_at IS NULL
  UNION
  SELECT c.subject FROM idp_invite_claims c
  WHERE c.org_invitation_id IN (SELECT i.id FROM org_invitations i WHERE i.org_id = NEW.id)
    OR c.developer_invitation_id IN (SELECT d.id FROM developer_invitations d WHERE d.org_id = NEW.id)
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;
