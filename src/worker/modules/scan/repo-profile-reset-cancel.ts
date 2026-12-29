import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export function resetForCancel(db: D1Database, actor: ScanActor, id: string) {
  return first<{
    id: string;
    passId: string;
    requestId: string;
    state: string;
    actorDigest: string;
  }>(
    db,
    `SELECT i.id,i.pass_id passId,i.request_id requestId,i.state,c.actor_digest actorDigest
    FROM profile_reset_invitations i JOIN profile_desk_cases c ON c.org_id=i.org_id AND c.mode=i.mode AND c.pass_id=i.pass_id AND c.id=i.case_id
    WHERE i.org_id=? AND i.mode=? AND i.id=? AND i.scanner_id=? AND i.session_id=? AND i.staff_id=?`,
    [actor.orgId, actor.mode, id, actor.scanner?.id, actor.scanningSession?.id, actor.staff?.id],
  );
}
export async function cancelResetWrite(
  ctx: ServiceContext,
  actor: ScanActor,
  row: { id: string; passId: string; requestId: string; state: string; actorDigest: string },
) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_cancel',
    target: row.passId,
    now,
    tables: ['profile_reset_invitations'],
    checks: [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_reset_invitations i JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=i.pass_id AND c.id=i.case_id
      WHERE i.org_id={org} AND i.mode={mode} AND i.id=? AND i.pass_id=? AND i.request_id=? AND i.state=? AND c.actor_digest=?)`,
        [row.id, row.passId, row.requestId, row.state, row.actorDigest],
      ),
    ],
  });
  g.update('profile_reset_invitations', {
    where: { id: row.id, pass_id: row.passId, request_id: row.requestId, state: row.state },
    set: { state: 'cancelled' },
    require: 'one',
  });
  g.assert('lineage', [
    exists('profile_reset_invitations', { id: row.id, pass_id: row.passId, state: 'cancelled' }),
  ]);
  g.audit({
    at: now,
    orgId: actor.orgId,
    actorType: 'scanner',
    actorId: actor.scanner?.id ?? '',
    action: 'profile.reset_cancelled',
    targetType: 'profile_request',
    targetId: row.requestId,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: null,
  });
  await g.commit();
}
