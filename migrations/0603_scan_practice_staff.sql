-- Practice staff are per creator: one live practice row per (org, creator). Sam Practice has no creator
-- (NULL), which COALESCE folds to '' so it stays one per org. `practice` stays fixed at insert (trigger
-- scan_staff_practice_fixed from 0558).
DROP INDEX scan_staff_practice_one;
CREATE UNIQUE INDEX scan_staff_practice_one ON scan_staff (org_id, COALESCE(created_by, '')) WHERE practice = 1 AND disabled_at IS NULL;

-- A practice row never carries an account link or a badge: neither exists for it outside Test, so the data refuses them.
CREATE TRIGGER scan_staff_practice_unlinked_ins BEFORE INSERT ON scan_staff
WHEN NEW.practice = 1 AND NEW.user_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a practice staff row has no account link'); END;
CREATE TRIGGER scan_staff_practice_unlinked_upd BEFORE UPDATE OF user_id ON scan_staff
WHEN NEW.practice = 1 AND NEW.user_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a practice staff row has no account link'); END;
CREATE TRIGGER scan_staff_badges_no_practice BEFORE INSERT ON scan_staff_badges
WHEN (SELECT practice FROM scan_staff WHERE id = NEW.staff_id) = 1
BEGIN SELECT RAISE(ABORT, 'a practice staff row has no badge'); END;
