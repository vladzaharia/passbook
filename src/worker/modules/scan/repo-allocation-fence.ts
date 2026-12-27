import { tenantCheck } from '../../platform/authority-cond.ts';

// Active delegations exclude every writer. A settled entry blocks another entry until exit.
export function allocationFence(passId: string, eventId: string | undefined, entry: boolean) {
  const spent =
    entry && eventId
      ? ` OR (unit.spent=1 AND unit.scope_id=? AND EXISTS(
    SELECT 1 FROM admission_visits visit JOIN admission_units used ON used.id=visit.unit_id
    WHERE used.scope_id=unit.scope_id AND used.pass_id=unit.pass_id AND visit.exit_id IS NULL))`
      : '';
  return tenantCheck(
    'lineage',
    `NOT EXISTS (SELECT 1 FROM admission_allocations unit
    WHERE unit.org_id={org} AND unit.mode={mode} AND unit.pass_id=? AND (unit.state='active'${spent}))`,
    entry && eventId ? [passId, eventId] : [passId],
  );
}
