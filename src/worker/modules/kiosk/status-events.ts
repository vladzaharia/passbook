import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  claimMark,
  claimOnline,
  insertStatusEvent,
  type KioskRef,
  type KioskStatusEvent,
  type StatusMark,
} from './repo-status-feed.ts';

export const NETWORK_REFUSED_EVERY_MS = 3_600_000;

/** The one writer; a failure is logged with a code and never reaches the caller. */
export async function emitKioskStatus(
  ctx: ServiceContext,
  k: KioskRef,
  status: KioskStatusEvent,
): Promise<void> {
  try {
    await insertStatusEvent(ctx.env.DB, k, status, ctx.clock.now());
  } catch {
    ctx.log.error('kiosk.status_event.failed', {
      orgId: k.orgId,
      code: 'KIOSK_STATUS_EVENT_FAILED',
    });
  }
}

async function announce(
  ctx: ServiceContext,
  mark: StatusMark,
  status: KioskStatusEvent,
  scope: { orgId: string; mode: Mode; scannerId?: string },
  since: number,
): Promise<void> {
  try {
    const taken = await claimMark(ctx.env.DB, mark, scope, ctx.clock.now(), since);
    for (const row of taken)
      await emitKioskStatus(
        ctx,
        { scannerId: row.scanner_id, orgId: scope.orgId, mode: scope.mode },
        status,
      );
  } catch {
    ctx.log.error('kiosk.status_event.failed', {
      orgId: scope.orgId,
      code: 'KIOSK_STATUS_EVENT_FAILED',
    });
  }
}

/** The kiosk's lookup lock engaged: once per lock, `lockMs` long. */
export const kioskLookupLocked = (ctx: ServiceContext, k: KioskRef, lockMs: number) =>
  announce(
    ctx,
    'locked_at',
    'lookup_locked',
    { orgId: k.orgId, mode: k.mode, scannerId: k.scannerId },
    ctx.clock.now() - lockMs,
  );

/** The org's code budget closed: every kiosk of the org and mode, once per window (starting `windowStart`). */
export const orgCodeCapClosed = (
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  windowStart: number,
) => announce(ctx, 'locked_at', 'lookup_locked', { orgId, mode }, windowStart);

/** The kiosk was refused for its network: once per kiosk per hour. */
export const kioskNetworkRefused = (ctx: ServiceContext, k: KioskRef) =>
  announce(
    ctx,
    'network_refused_at',
    'network_refused',
    { orgId: k.orgId, mode: k.mode, scannerId: k.scannerId },
    ctx.clock.now() - NETWORK_REFUSED_EVERY_MS,
  );

/** A heartbeat arrived: when the kiosk was offline it is online now, once. Takes the beat itself. */
export async function kioskBeat(ctx: ServiceContext, k: KioskRef): Promise<void> {
  try {
    if (await claimOnline(ctx.env.DB, k.scannerId, ctx.clock.now()))
      await emitKioskStatus(ctx, k, 'online');
  } catch {
    ctx.log.error('kiosk.status_event.failed', {
      orgId: k.orgId,
      code: 'KIOSK_STATUS_EVENT_FAILED',
    });
  }
}
