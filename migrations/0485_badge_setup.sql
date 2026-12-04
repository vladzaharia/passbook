-- Badge setup codes (BO3). Adds columns and triggers only. The code is stored as a MAC, never in clear.
-- Not an authority change: no auth_epoch moves when a code is issued or cleared.
ALTER TABLE scan_staff_badges ADD COLUMN setup_code_hash TEXT;
ALTER TABLE scan_staff_badges ADD COLUMN setup_mac_version INTEGER;
ALTER TABLE scan_staff_badges ADD COLUMN setup_issued_at INTEGER;
ALTER TABLE scan_staff_badges ADD COLUMN setup_expires_at INTEGER;
ALTER TABLE scan_staff_badges ADD COLUMN setup_issued_by_user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
CREATE INDEX scan_staff_badges_setup_issued_by ON scan_staff_badges (setup_issued_by_user_id);
-- When the personal badge PIN hash last changed (set, change, clear or rehash). A code counts only if it was issued after.
ALTER TABLE scan_staff ADD COLUMN badge_pin_changed_at INTEGER;

-- The four code columns come together or not at all, and a code expires after it is issued.
CREATE TRIGGER scan_staff_badges_setup_shape_insert BEFORE INSERT ON scan_staff_badges
WHEN (NEW.setup_code_hash IS NULL) != (NEW.setup_mac_version IS NULL) OR (NEW.setup_code_hash IS NULL) != (NEW.setup_issued_at IS NULL)
  OR (NEW.setup_code_hash IS NULL) != (NEW.setup_expires_at IS NULL) OR NEW.setup_expires_at <= NEW.setup_issued_at
  OR (NEW.setup_code_hash IS NOT NULL AND NEW.ended_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'badge_setup_shape'); END;
CREATE TRIGGER scan_staff_badges_setup_shape_update BEFORE UPDATE OF setup_code_hash, setup_mac_version, setup_issued_at, setup_expires_at ON scan_staff_badges
WHEN (NEW.setup_code_hash IS NULL) != (NEW.setup_mac_version IS NULL) OR (NEW.setup_code_hash IS NULL) != (NEW.setup_issued_at IS NULL)
  OR (NEW.setup_code_hash IS NULL) != (NEW.setup_expires_at IS NULL) OR NEW.setup_expires_at <= NEW.setup_issued_at
BEGIN SELECT RAISE(ABORT, 'badge_setup_shape'); END;
-- `ended_once` freezes only ended_at and end_cause: a code is refused on an ended link here.
CREATE TRIGGER scan_staff_badges_setup_ended BEFORE UPDATE OF setup_code_hash ON scan_staff_badges
WHEN NEW.setup_code_hash IS NOT NULL AND NEW.ended_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'badge_ended'); END;
-- A link that ends takes its code with it.
CREATE TRIGGER scan_staff_badges_setup_clear_on_end AFTER UPDATE OF ended_at ON scan_staff_badges
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.setup_code_hash IS NOT NULL
BEGIN
  UPDATE scan_staff_badges SET setup_code_hash = NULL, setup_mac_version = NULL, setup_issued_at = NULL,
    setup_expires_at = NULL, setup_issued_by_user_id = NULL WHERE id = NEW.id;
END;

-- Any change of the personal PIN hash (set, change, clear, rehash) moves the stamp and kills every code of
-- the person, so a code that was seen cannot come back after a reset, a root retirement or a restore.
CREATE TRIGGER scan_staff_badge_pin_changed AFTER UPDATE OF badge_pin_hash ON scan_staff
WHEN NEW.badge_pin_hash IS NOT OLD.badge_pin_hash
BEGIN
  UPDATE scan_staff SET badge_pin_changed_at = MAX(NEW.updated_at, COALESCE(OLD.badge_pin_changed_at, 0) + 1) WHERE id = NEW.id;
  UPDATE scan_staff_badges SET setup_code_hash = NULL, setup_mac_version = NULL, setup_issued_at = NULL,
    setup_expires_at = NULL, setup_issued_by_user_id = NULL WHERE staff_id = NEW.id AND setup_code_hash IS NOT NULL;
END;
