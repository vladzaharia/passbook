import type { Mode } from '../../../shared/contracts/common.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { claimMark, claimOnline, type KioskRef, type StatusMark } from './repo-status-feed.ts';

export const NETWORK_REFUSED_EVERY_MS = 3_600_000;

async function announce(
  ctx: ServiceContext,
  mark: StatusMark,
  scope: { orgId: string; mode: Mode; scannerId?: string },
  since: number,
): Promise<boolean> {
  try {
    await claimMark(ctx.env.DB, mark, scope, ctx.clock.now(), since);
    return true;
  } catch (error) {
    ctx.log.error('kiosk.status_event.failed', {
      orgId: scope.orgId,
      code: 'KIOSK_STATUS_EVENT_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unknown',
    });
    return false;
  }
}

/** The kiosk's lookup lock engaged: once per lock, `lockMs` long. */
export const kioskLookupLocked = (ctx: ServiceContext, k: KioskRef, lockMs: number) =>
  announce(
    ctx,
    'locked_at',
    { orgId: k.orgId, mode: k.mode, scannerId: k.scannerId },
    ctx.clock.now() - lockMs,
  );

/** The org's code budget closed: every kiosk of the org and mode, once per window (starting `windowStart`). */
export const orgCodeCapClosed = (
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  windowStart: number,
) => announce(ctx, 'locked_at', { orgId, mode }, windowStart);

/** The kiosk was refused for its network: once per kiosk per hour. */
export const kioskNetworkRefused = (ctx: ServiceContext, k: KioskRef) =>
  announce(
    ctx,
    'network_refused_at',
    { orgId: k.orgId, mode: k.mode, scannerId: k.scannerId },
    ctx.clock.now() - NETWORK_REFUSED_EVERY_MS,
  );

/** A heartbeat arrived: when the kiosk was offline it is online now, once. Takes the beat itself. */
export async function kioskBeat(ctx: ServiceContext, k: KioskRef): Promise<void> {
  try {
    await claimOnline(ctx.env.DB, k.scannerId, ctx.clock.now());
  } catch (error) {
    ctx.log.error('kiosk.status_event.failed', {
      orgId: k.orgId,
      code: 'KIOSK_STATUS_EVENT_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unknown',
    });
  }
}
