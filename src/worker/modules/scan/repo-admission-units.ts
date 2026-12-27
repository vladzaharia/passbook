import type { Grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { EventValues } from './repo-events-write.ts';

/** A new occurrence receives both counters inside its creation grant. */
export function addAdmissionScope(g: Grant, event: EventValues, arrivals: number) {
  g.insertSelect(
    'admission_scopes',
    ['id', 'opens_at', 'closes_at', 'places', 'arrivals'],
    [event.id, event.opensAt, event.closesAt, event.capacity, arrivals],
  );
  g.assert('lineage', [
    exists('admission_scopes', { id: event.id, places: event.capacity, arrivals }),
    exists('admission_capacity', {
      scope_id: event.id,
      dimension: 'places',
      maximum: event.capacity,
    }),
    exists('admission_capacity', { scope_id: event.id, dimension: 'arrivals', maximum: arrivals }),
  ]);
}

/** An enrolled occurrence counts its own units, including anonymous guests and retained visits. */
export function admissionTotalSql(org: string, mode: string, event: string, inside: boolean) {
  return `(SELECT count(*) FROM admission_visits v
    WHERE v.org_id=${org} AND v.mode=${mode} AND v.scope_id=${event}
    AND ${inside ? 'v.exit_id IS NULL' : 'v.visit_no=1'}
    HAVING EXISTS (SELECT 1 FROM admission_scopes a WHERE a.org_id=${org}
      AND a.mode=${mode} AND a.id=${event}))`;
}

/** A return requires a place but cannot spend a second first-arrival allocation. */
export function admissionFullSql() {
  return `(SELECT (count(*)<>2 OR COALESCE(MAX(c.committed+c.delegated>=c.maximum AND
      (c.dimension='places' OR NOT EXISTS (
        SELECT 1 FROM admission_units u WHERE u.org_id=c.org_id AND u.mode=c.mode
          AND u.scope_id=c.scope_id AND u.pass_id=capacity_scope.pass_id))),1))
    FROM admission_capacity c
    WHERE c.org_id=capacity_scope.org_id AND c.mode=capacity_scope.mode
      AND c.scope_id=capacity_scope.event_id
    )`;
}

/** Reconstruct each authoritative dimension and compare it to the live allocation. */
export function admissionTotals(db: D1Database, orgId: string, scopeId: string) {
  return all<{ dimension: string; committed: number; maximum: number; counted: number }>(
    db,
    `SELECT c.dimension,c.committed,c.maximum,count(v.id) AS counted FROM admission_capacity c
     LEFT JOIN admission_visits v ON v.org_id=c.org_id AND v.mode=c.mode AND v.scope_id=c.scope_id
       AND ((c.dimension='places' AND v.exit_id IS NULL) OR (c.dimension='arrivals' AND v.visit_no=1))
     WHERE c.org_id=? AND c.mode='test' AND c.scope_id=? GROUP BY c.dimension ORDER BY c.dimension`,
    [orgId, scopeId],
  );
}

export async function hasAdmissionScope(db: D1Database, actor: import('./actor.ts').ScanActor) {
  if (actor.mode !== 'test') return false;
  const eventIds = (actor.events ?? (actor.event ? [{ event: actor.event }] : [])).map(
    ({ event }) => event.id,
  );
  if (!eventIds.length) return false;
  return !!(await first(
    db,
    `SELECT 1 FROM admission_scopes WHERE org_id=? AND mode=? AND id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [actor.orgId, actor.mode, JSON.stringify(eventIds)],
  ));
}
