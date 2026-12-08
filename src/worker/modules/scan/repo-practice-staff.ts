import { all, first } from '../../platform/db.ts';

/** Who made a practice row of the org; null when the id is not a practice row. */
export const practiceOwnerOf = (db: D1Database, orgId: string, id: string) =>
  first<{ created_by: string | null }>(
    db,
    'SELECT created_by FROM scan_staff WHERE id = ? AND org_id = ? AND practice = 1',
    [id, orgId],
  );

/** The one active practice row a learner holds in the org, if any. */
export const ownPracticeStaffId = (db: D1Database, orgId: string, userId: string) =>
  first<{ id: string; created_at: number; created_by: string }>(
    db,
    'SELECT id, created_at, created_by FROM scan_staff WHERE org_id = ? AND practice = 1 AND created_by = ? AND disabled_at IS NULL',
    [orgId, userId],
  );

/** Practice rows with no edit and no scan since `cutoff`; Sam (no creator) is never among them. */
export const idlePracticeStaff = (db: D1Database, cutoff: number, limit: number) =>
  all<{ id: string; org_id: string }>(
    db,
    `SELECT s.id, s.org_id FROM scan_staff s
     WHERE s.practice = 1 AND s.created_by IS NOT NULL AND s.updated_at < ?
       AND NOT EXISTS (SELECT 1 FROM scans c WHERE c.staff_id = s.id AND c.at >= ?)
     ORDER BY s.updated_at, s.id LIMIT ?`,
    [cutoff, cutoff, limit],
  );
