-- What a staff binding on a scanner was made with, and the step-up held on it. All nullable: a PIN
-- binding has no badge, no step-up and a null staff_level (the level is then derived from the PIN).
-- staff_via is the factor plus the PIN kind ("static", "rolling+personal", "pin"). staff_level is the
-- assurance level verified at bind. staff_step_level and staff_step_seen_at hold a step-up: seen_at
-- moves on a person's write only and lapses after 15 minutes idle. The unbind paths clear all seven.
-- staff_badge_credential_generation and staff_badge_lifecycle_generation are the pass's generations at
-- bind: a reissue, a rotate or a void moves them and ends the binding on the next request.
-- A deleted link nulls staff_badge_id; a binding with a badge via and no link id is not bound.
ALTER TABLE scanners ADD COLUMN staff_via TEXT;
ALTER TABLE scanners ADD COLUMN staff_badge_id TEXT REFERENCES scan_staff_badges (id) ON DELETE SET NULL;
ALTER TABLE scanners ADD COLUMN staff_level TEXT;
ALTER TABLE scanners ADD COLUMN staff_step_level TEXT;
ALTER TABLE scanners ADD COLUMN staff_step_seen_at INTEGER;
ALTER TABLE scanners ADD COLUMN staff_badge_credential_generation INTEGER;
ALTER TABLE scanners ADD COLUMN staff_badge_lifecycle_generation INTEGER;
-- The link's delete (ON DELETE SET NULL) finds the scanners bound with it.
CREATE INDEX idx_scanners_staff_badge ON scanners (staff_badge_id) WHERE staff_badge_id IS NOT NULL;

-- A challenge counts the PIN tries made on it: three, then it is dead (D16 caps still count per person).
ALTER TABLE scan_badge_challenges ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;

-- What the first read fenced on, so the PIN step commits against it, not against a fresh read: the tag
-- binding, the pass's generations and the policy revision.
ALTER TABLE scan_badge_challenges ADD COLUMN binding_id TEXT;
ALTER TABLE scan_badge_challenges ADD COLUMN credential_generation INTEGER;
ALTER TABLE scan_badge_challenges ADD COLUMN lifecycle_generation INTEGER;
ALTER TABLE scan_badge_challenges ADD COLUMN config_revision INTEGER;

-- Recreates the BL3 trigger (0449) so a MAC-root rehash, which rewrites the hash and its mac version
-- with the PIN unchanged, does not end the person's bindings; a new PIN (set_at) or a new hash under the
-- same root still does. Must sort after 0449.
DROP TRIGGER IF EXISTS scan_staff_badge_pin_epoch;
CREATE TRIGGER scan_staff_badge_pin_epoch AFTER UPDATE OF badge_pin_hash, badge_pin_set_at ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND (NEW.badge_pin_set_at IS NOT OLD.badge_pin_set_at OR (NEW.badge_pin_hash IS NOT OLD.badge_pin_hash AND (NEW.badge_pin_mac_version IS OLD.badge_pin_mac_version OR NEW.badge_pin_set_at IS NULL)))
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;
