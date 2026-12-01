import { all } from '../../platform/db.ts';

export interface DoorDayRow {
  id: string;
  day: string;
  scanners: number;
  staff: number;
}

/** Door days of the org's started event passes that are on `day` (org-zone date), with the size's extras in the version bought. */
export const doorDaysOn = (db: D1Database, orgId: string, day: string, now: number) =>
  all<DoorDayRow>(
    db,
    `SELECT e.id, b.ref AS day, c.scanners, c.staff FROM event_passes e
     JOIN event_pass_bindings b ON b.event_pass_id = e.id AND b.kind = 'door_day'
     JOIN catalog_event_passes c ON c.version = e.catalog_version AND c.size = e.size
     WHERE e.org_id = ? AND e.status = 'active' AND e.ends_at > ? AND b.ref = ?
     ORDER BY e.id`,
    [orgId, now, day],
  );
