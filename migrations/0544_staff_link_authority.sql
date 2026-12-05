-- R6a: a staff link is authority. A link set, moved or cleared ends every binding of that staff row,
-- PIN, badge and link alike. A new trigger beside scan_staff_auth_epoch (0363) and scan_staff_badge_pin_epoch (0472).
CREATE TRIGGER scan_staff_link_epoch AFTER UPDATE OF user_id ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND NEW.user_id IS NOT OLD.user_id
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;

-- A disabled or reactivated account ends the bindings of every staff row linked to it.
CREATE TRIGGER users_staff_link_epoch AFTER UPDATE OF status ON users
WHEN NEW.status IS NOT OLD.status
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE user_id = NEW.id; END;

-- The device a staff link joined. A link scanner lives only as long as the link: the triggers below revoke it.
ALTER TABLE scanning_devices ADD COLUMN staff_user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
CREATE INDEX scanning_devices_staff_user ON scanning_devices (staff_user_id) WHERE staff_user_id IS NOT NULL;

-- At most one live link device per person per scanning session. revoked_at is on scanners, so a trigger holds it.
CREATE TRIGGER scanning_devices_staff_cap BEFORE INSERT ON scanning_devices
WHEN NEW.staff_user_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM scanning_devices d JOIN scanners s ON s.id = d.scanner_id
  WHERE d.staff_user_id = NEW.staff_user_id AND d.session_id = NEW.session_id AND s.revoked_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: scanning_devices.staff_user_id, scanning_devices.session_id'); END;

-- A staff link ends when the row moves to another user or none, is disabled, is deleted, or its org leaves
-- active. Whatever path does it, the person's link scanners in that org are revoked; the scanners credential
-- epoch trigger (0297) bumps on revoked_at, so every token of theirs stops at once.
CREATE TRIGGER scan_staff_link_ended_user AFTER UPDATE OF user_id ON scan_staff
WHEN OLD.user_id IS NOT NULL AND NEW.user_id IS NOT OLD.user_id
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE org_id = OLD.org_id AND revoked_at IS NULL
    AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = OLD.user_id AND org_id = OLD.org_id);
END;

CREATE TRIGGER scan_staff_link_ended_disabled AFTER UPDATE OF disabled_at ON scan_staff
WHEN OLD.user_id IS NOT NULL AND NEW.disabled_at IS NOT NULL AND OLD.disabled_at IS NULL
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE org_id = OLD.org_id AND revoked_at IS NULL
    AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = OLD.user_id AND org_id = OLD.org_id);
END;

CREATE TRIGGER scan_staff_link_ended_deleted AFTER DELETE ON scan_staff
WHEN OLD.user_id IS NOT NULL
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE org_id = OLD.org_id AND revoked_at IS NULL
    AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = OLD.user_id AND org_id = OLD.org_id);
END;

CREATE TRIGGER orgs_staff_link_ended AFTER UPDATE OF status ON orgs
WHEN OLD.status = 'active' AND NEW.status IS NOT 'active'
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE org_id = NEW.id AND revoked_at IS NULL
    AND id IN (SELECT scanner_id FROM scanning_devices WHERE org_id = NEW.id AND staff_user_id IS NOT NULL);
END;

-- A deleted user: their device rows lose staff_user_id by ON DELETE SET NULL, so revoke before that runs.
CREATE TRIGGER users_staff_link_ended BEFORE DELETE ON users
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE revoked_at IS NULL AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = OLD.id);
END;

-- A deactivated user keeps no link scanner either: the auth_bump above only unbinds the staff row.
CREATE TRIGGER users_staff_link_deactivated AFTER UPDATE OF status ON users
WHEN OLD.status = 'active' AND NEW.status IS NOT 'active'
BEGIN
  UPDATE scanners SET revoked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), revoked_reason = 'staff_link_ended'
  WHERE revoked_at IS NULL AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = NEW.id);
END;
