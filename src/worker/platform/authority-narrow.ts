// The grant's narrow principals (requester, staff link): one place the grant calls for both.

import { exists, type GrantCond } from './authority-cond.ts';
import type { Principal } from './authority-principal.ts';
import { profileBind } from './authority-profile.ts';
import { type BindExtra, requesterBind, requesterGuard } from './authority-requester.ts';
import { staffLinkBind, staffLinkGuard } from './authority-staff-link.ts';

export { requesterPassConds, rowOf } from './authority-requester.ts';

type Lineage = { assert(reason: 'lineage', conds: GrantCond[]): unknown };

export function narrowGuard(p: Principal, verb: string | null, table: string): void {
  if (
    p.kind === 'profile' &&
    verb &&
    !(
      verb === 'updating' &&
      ['beneficiary_invites', 'person_delegations', 'carrier_handoffs'].includes(table)
    )
  )
    profileBind(p, table, {}, verb);
  requesterGuard(p, verb, table);
  staffLinkGuard(p, verb, table);
}

export function narrowBind(
  input: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  now: number,
  extra: BindExtra,
  lineage: Lineage,
): void {
  profileBind(input.principal, table, named, extra.set ? 'updating' : null);
  requesterBind(input, table, named, now, extra, lineage);
  // A rebind reaches only a live device this person joined in this scanning session.
  if (staffLinkBind(input, table, named, extra, now) && input.principal.kind === 'staff_link')
    lineage.assert('lineage', [
      exists('scanning_devices', {
        scanner_id: input.target ?? '',
        staff_user_id: input.principal.userId,
        session_id: input.principal.scanningSessionId,
      }),
      exists('scanners', {
        id: input.target ?? '',
        revoked_at: null,
        device_role: 'scan',
        kind: 'device',
      }),
    ]);
}
