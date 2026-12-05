import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';

/**
 * A pass whose current void was written by its connection: voided, not removed, flagged missing or
 * voided upstream, and the newest version that is not a re-sign is the connection's own write. A
 * person's void leaves the flag alone but adds a version of its own, so the flag alone is not enough.
 * `alias` names the passes table in the statement it joins; values are bound.
 */
function connectionVoidSql(alias: string, since: number | undefined): string {
  return `${alias}.status = 'voided' AND ${alias}.removed_at IS NULL AND ${alias}.deleted_at IS NULL
      AND ${alias}.connection_id = ?
      AND ${alias}.sync_error_code IN ('RECORD_MISSING', 'RECORD_VOIDED')
      AND EXISTS (SELECT 1 FROM pass_versions v WHERE v.pass_id = ${alias}.id AND v.cause = 'connection'
        AND v.actor_id = ${alias}.connection_id
        AND v.version = (SELECT MAX(w.version) FROM pass_versions w WHERE w.pass_id = ${alias}.id AND w.cause != 'resign')${
          since === undefined ? '' : ' AND v.created_at >= ?'
        })`;
}

/** The list and selection filter: the passes of `connectionId` voided by it (since `since`, ms). */
export function voidedByConnectionFilter(
  connectionId: string,
  since?: number,
): { sql: string; params: (string | number)[] } {
  return {
    sql: connectionVoidSql('passes', since),
    params: since === undefined ? [connectionId] : [connectionId, since],
  };
}

/** The same rule as a check on one pass's write: it must still hold in the write's own batch. */
export function voidedByConnectionCheck(
  passId: string,
  connectionId: string,
  since?: number,
): Check {
  const sql = connectionVoidSql('p', since);
  return tenantCheck(
    'config',
    `EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.org_id = {org} AND p.mode = {mode} AND ${sql})`,
    since === undefined ? [passId, connectionId] : [passId, connectionId, since],
  );
}

/** Whether the pass's current void is still the connection's write (the filter's rule on one pass). */
export async function isConnectionVoid(
  db: D1Database,
  passId: string,
  connectionId: string,
  since?: number,
): Promise<boolean> {
  const rule = voidedByConnectionFilter(connectionId, since);
  return (
    (await first(db, `SELECT 1 AS ok FROM passes WHERE id = ? AND ${rule.sql}`, [
      passId,
      ...rule.params,
    ])) !== null
  );
}
