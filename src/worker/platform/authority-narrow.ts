// The grant's narrow principals (requester, staff link): one place the grant calls for both.

import { exists, type GrantCond, tenantSql } from './authority-cond.ts';
import { ne } from './authority-expr.ts';
import { joinCodeBind, joinCodeGuard } from './authority-join-code.ts';
import type { Principal } from './authority-principal.ts';
import { type BindExtra, requesterBind, requesterGuard } from './authority-requester.ts';
import { staffLinkBind, staffLinkGuard } from './authority-staff-link.ts';

export { requesterPassConds, rowOf } from './authority-requester.ts';

type Lineage = { assert(reason: 'lineage', conds: GrantCond[]): unknown };

export function narrowGuard(p: Principal, verb: string | null, table: string): void {
  requesterGuard(p, verb, table);
  staffLinkGuard(p, verb, table);
  joinCodeGuard(p, verb, table);
}

export function narrowBind(
  input: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  now: number,
  extra: BindExtra,
  lineage: Lineage,
): void {
  requesterBind(input, table, named, now, extra, lineage);
  // A claim reaches only an unpaired Scanner row of the code's own door, never an admin's own session.
  if (joinCodeBind(input, table, named, extra, now) && input.principal.kind === 'join_code')
    lineage.assert('lineage', [
      exists('scanning_devices', {
        scanner_id: input.target ?? '',
        session_id: input.principal.sessionId,
        surface: ne('operator'),
      }),
      tenantSql(
        'NOT EXISTS (SELECT 1 FROM scanner_setups m WHERE m.scanner_id = ? AND m.admin_session = 1)',
        [input.target ?? ''],
      ),
      // A row an admin is pairing right now (a live pair code) is not spare: its code must still work.
      tenantSql(
        'NOT EXISTS (SELECT 1 FROM scanners x WHERE x.id = ? AND x.pair_code_hash IS NOT NULL AND (x.pair_expires_at IS NULL OR x.pair_expires_at > ?))',
        [input.target ?? '', now],
      ),
    ]);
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
