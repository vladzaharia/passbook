import { all, stmt } from '../../platform/db.ts';

export const MAX_TARGETS = 50;

export const existingOrgIds = async (
  db: D1Database,
  ids: readonly string[],
): Promise<Set<string>> =>
  new Set(
    (
      await all<{ id: string }>(
        db,
        `SELECT id FROM orgs WHERE status <> 'deleted' AND id IN (${ids.map(() => '?').join(',')})`,
        ids,
      )
    ).map((r) => r.id),
  );

/** Org names of four or more characters, for the authoring guard. */
export const orgNames = (db: D1Database) =>
  all<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM orgs WHERE status <> 'deleted' AND length(trim(name)) >= 4`,
  );

export const targetIds = async (db: D1Database, incidentId: string): Promise<string[]> =>
  (
    await all<{ org_id: string }>(
      db,
      'SELECT org_id FROM status_incident_orgs WHERE incident_id = ? ORDER BY org_id',
      [incidentId],
    )
  ).map((r) => r.org_id);

export const insertTargetStmt = (db: D1Database, incidentId: string, orgId: string, at: number) =>
  stmt(
    db,
    'INSERT OR IGNORE INTO status_incident_orgs (incident_id, org_id, added_at) VALUES (?, ?, ?)',
    [incidentId, orgId, at],
  );

export const OPEN_ORGS_NOTE = `EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND audience = 'orgs'
  AND resolved_at IS NULL AND withdrawn_at IS NULL)`;
/** The list of an open `orgs` note only; an `all` or closed note changes nothing. */
export const addTargetStmt = (db: D1Database, incidentId: string, orgId: string, at: number) =>
  stmt(
    db,
    `INSERT OR IGNORE INTO status_incident_orgs (incident_id, org_id, added_at)
     SELECT ?, ?, ? WHERE ${OPEN_ORGS_NOTE}`,
    [incidentId, orgId, at, incidentId],
  );
export const removeTargetStmt = (db: D1Database, incidentId: string, orgId: string) =>
  stmt(
    db,
    `DELETE FROM status_incident_orgs WHERE incident_id = ? AND org_id = ? AND ${OPEN_ORGS_NOTE}`,
    [incidentId, orgId, incidentId],
  );
