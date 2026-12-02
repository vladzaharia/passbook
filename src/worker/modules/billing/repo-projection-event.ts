import { all, first } from '../../platform/db.ts';

/** The org's usage day holding `now`, in the zone its period was opened with: the day `dueOrgs` opens door days by. */
export const usageDayAt = (db: D1Database, orgId: string, now: number) =>
  first<{ local_day: string; end_ms: number }>(
    db,
    'SELECT local_day, end_ms FROM usage_day_bounds WHERE org_id = ? AND start_ms <= ? AND end_ms > ?',
    [orgId, now, now],
  );

export interface DoorDayRow {
  id: string;
  version: number;
  day: string;
  scanners: number;
  staff: number;
}

/** Door days of the org's started event passes that are on `day` (org-zone date), with the size's extras in the version bought. */
export const doorDaysOn = (db: D1Database, orgId: string, day: string, now: number) =>
  all<DoorDayRow>(
    db,
    `SELECT e.id, e.catalog_version AS version, b.ref AS day, c.scanners, c.staff FROM event_passes e
     JOIN event_pass_bindings b ON b.event_pass_id = e.id AND b.kind = 'door_day'
     JOIN catalog_event_passes c ON c.version = e.catalog_version AND c.size = e.size
     WHERE e.org_id = ? AND e.status = 'active' AND e.ends_at > ? AND b.ref = ?
     ORDER BY e.id`,
    [orgId, now, day],
  );

export interface DoorFeatureRow {
  id: string;
  grants: string;
  requires: string;
}

/** The feature add-ons the plan named in `eventPass.doorFeaturesOf` includes (or a lower one does), in the version bought. */
export const doorFeatureAddons = (db: D1Database, version: number) =>
  all<DoorFeatureRow>(
    db,
    `SELECT a.id, a.grants, a.requires FROM catalog_addons a
     JOIN catalog_plans ip ON ip.version = a.version AND ip.id = a.included_from
     JOIN catalog_versions v ON v.version = a.version
     JOIN catalog_plans dp ON dp.version = a.version AND dp.id = json_extract(v.doc_json, '$.eventPass.doorFeaturesOf')
     WHERE a.version = ? AND a.kind = 'feature' AND ip.rank <= dp.rank
     ORDER BY a.ord`,
    [version],
  );
