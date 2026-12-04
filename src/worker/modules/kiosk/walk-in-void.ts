import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { SYSTEM } from '../passes/identity-move-revoke.ts';
import { setPassStatus } from '../passes/service-status.ts';
import { unacceptedWalkIns } from './repo-walk-in-void.ts';

/** Time the walk-in request has to store its acceptances before the sweep treats them as lost. */
export const WALK_IN_GRACE_MS = 10 * 60_000;
/** How far back a run looks; older ones were missed by a long outage and are the desk's. */
const LOOKBACK_MS = 24 * 3_600_000;
const BATCH = 25;

/**
 * Per minute: a kiosk walk-in pass whose agreement acceptances never landed (the request could not void it:
 * the kiosk has no authority) is voided by the system, once, with an audit row. A pass with its acceptances, or
 * one not issued by a kiosk walk-in, is never touched.
 */
export async function sweepUnacceptedWalkIns(ctx: ServiceContext): Promise<void> {
  const to = ctx.clock.now() - WALK_IN_GRACE_MS;
  let found: Awaited<ReturnType<typeof unacceptedWalkIns>>;
  try {
    found = await unacceptedWalkIns(ctx.env.DB, { from: to - LOOKBACK_MS, to, limit: BATCH });
  } catch {
    ctx.log.error('kiosk.walk_in_void.failed', { code: 'KIOSK_WALK_IN_VOID_FAILED' });
    return;
  }
  for (const { passId, orgId } of found) {
    try {
      await setPassStatus(ctx, SYSTEM, passId, 'voided', orgId);
      await recordAudit(ctx, {
        orgId,
        actorType: 'system',
        actorId: null,
        action: 'kiosk.walk_in_void',
        targetType: 'pass',
        targetId: passId,
        detail: { reason: 'acceptances_missing' },
      });
      ctx.log.warn('kiosk.walk_in_voided', { orgId, code: 'KIOSK_WALK_IN_UNACCEPTED' });
    } catch {
      ctx.log.error('kiosk.walk_in_void.failed', { orgId, code: 'KIOSK_WALK_IN_VOID_FAILED' });
    }
  }
}
