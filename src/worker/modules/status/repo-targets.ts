import type { Actor } from '../../platform/actor.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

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

const TABLE = 'status_incident_orgs';

/** The platform grant for opening or editing a note: its rows, first update and targets commit together. */
export const incidentGrant = (
  ctx: ServiceContext,
  who: Actor,
  purpose: 'platform.status.incident_open' | 'platform.status.incident_edit',
  incidentId: string,
): Grant =>
  grant(ctx, {
    purpose,
    principal: who.principal,
    checks: who.checks,
    target: incidentId,
    tables: [TABLE, 'status_incidents', 'status_incident_updates'],
  });
const COLUMNS = ['incident_id', 'org_id', 'added_at'];

/** Binds `[id]`: the note is an open `orgs` note. */
export const OPEN_ORGS_NOTE = `EXISTS (SELECT 1 FROM status_incidents WHERE id = ? AND audience = 'orgs'
  AND resolved_at IS NULL AND withdrawn_at IS NULL)`;
export const openOrgsNote = (incidentId: string) => tenantSql(OPEN_ORGS_NOTE, [incidentId]);

/** A new note's targets: written in the grant that writes the note, after its row. */
export const insertTargets = (
  g: Grant,
  incidentId: string,
  orgIds: readonly string[],
  at: number,
) => {
  for (const orgId of orgIds) g.insertSelect(TABLE, COLUMNS, [incidentId, orgId, at]);
};

/** The list of an open `orgs` note only; an `all` or closed note changes nothing. The caller passes new orgs. */
export const addTarget = (g: Grant, incidentId: string, orgId: string, at: number) =>
  g.insertSelect(TABLE, COLUMNS, [incidentId, orgId, at], { when: [openOrgsNote(incidentId)] });
export const removeTarget = (g: Grant, incidentId: string, orgId: string) =>
  g.delete(TABLE, {
    where: { incident_id: incidentId, org_id: orgId },
    when: [openOrgsNote(incidentId)],
  });
