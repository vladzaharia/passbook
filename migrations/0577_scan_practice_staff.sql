-- Practice staff are per creator: one live practice row per (org, creator). Sam Practice has no creator
-- (NULL), which COALESCE folds to '' so it stays one per org. `practice` stays fixed at insert (trigger
-- scan_staff_practice_fixed from 0558).
DROP INDEX scan_staff_practice_one;
CREATE UNIQUE INDEX scan_staff_practice_one ON scan_staff (org_id, COALESCE(created_by, '')) WHERE practice = 1 AND disabled_at IS NULL;
