-- R6a: a staff link is authority. A link set, moved or cleared ends every binding of that staff row,
-- PIN, badge and link alike. A new trigger beside scan_staff_auth_epoch (0363) and scan_staff_badge_pin_epoch (0472).
CREATE TRIGGER scan_staff_link_epoch AFTER UPDATE OF user_id ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND NEW.user_id IS NOT OLD.user_id
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;

-- A disabled or reactivated account ends the bindings of every staff row linked to it.
CREATE TRIGGER users_staff_link_epoch AFTER UPDATE OF status ON users
WHEN NEW.status IS NOT OLD.status
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE user_id = NEW.id; END;

-- The device a staff link joined: one per (session, user, device key), so a rejoin reuses it.
ALTER TABLE scanning_devices ADD COLUMN staff_user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX scanning_devices_staff_key ON scanning_devices (session_id, staff_user_id, device_key)
  WHERE staff_user_id IS NOT NULL;
CREATE INDEX scanning_devices_staff_user ON scanning_devices (staff_user_id) WHERE staff_user_id IS NOT NULL;
