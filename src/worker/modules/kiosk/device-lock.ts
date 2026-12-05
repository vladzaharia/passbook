import { bump } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { MISSES_PER_WINDOW } from '../scan/misses.ts';
import { countSince, latestStart } from './repo-lookup-limits.ts';
import { kioskLookupLocked } from './status-events.ts';

export const LOCK_AFTER_MISSES = 3;
export const LOCK_MS = 60_000;
export const HIDE_MS = 10 * 60_000;
export const LOOKUPS_PER_WINDOW = 60;

export type KioskLockState =
  | { state: 'open' }
  | { state: 'locked' | 'hidden'; retryAfterS: number };

const keys = (scannerId: string) => ({
  miss: `kiosk:miss:${scannerId}`,
  lock: `kiosk:lock:${scannerId}`,
  hide: `kiosk:hide:${scannerId}`,
  lookups: `kiosk:lk:${scannerId}`,
});

function scannerIdOf(actor: ScanActor): string {
  if (!actor.scanner) throw new Error('A Lobby limit needs a device.');
  return actor.scanner.id;
}

/** Whether Find me and code entry are open on this device: 3 misses lock for 60 s, 30 in 10 min hide for 10 min. */
export async function kioskLockState(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<KioskLockState> {
  const now = ctx.clock.now();
  const k = keys(scannerIdOf(actor));
  const [hiddenAt, lockedAt] = await Promise.all([
    latestStart(ctx.env.DB, k.hide, now - HIDE_MS),
    latestStart(ctx.env.DB, k.lock, now - LOCK_MS),
  ]);
  if (hiddenAt !== null)
    return { state: 'hidden', retryAfterS: Math.ceil((hiddenAt + HIDE_MS - now) / 1000) };
  if (lockedAt !== null)
    return { state: 'locked', retryAfterS: Math.ceil((lockedAt + LOCK_MS - now) / 1000) };
  return { state: 'open' };
}

/** Locks at 3 misses in 60 s and hides at 30 in 10 min: the marks that `kioskLockState` reads. */
async function settleMisses(ctx: ServiceContext, actor: ScanActor, now: number): Promise<void> {
  const scannerId = scannerIdOf(actor);
  const k = keys(scannerId);
  const [recent, window, locked, hidden] = await Promise.all([
    countSince(ctx.env.DB, k.miss, now - LOCK_MS),
    countSince(ctx.env.DB, k.miss, now - HIDE_MS),
    latestStart(ctx.env.DB, k.lock, now - LOCK_MS),
    latestStart(ctx.env.DB, k.hide, now - HIDE_MS),
  ]);
  const kiosk = { scannerId, orgId: actor.orgId, mode: actor.mode };
  if (recent >= LOCK_AFTER_MISSES && locked === null) {
    await bump(ctx.env.DB, k.lock, now);
    await kioskLookupLocked(ctx, kiosk, LOCK_MS);
  }
  if (window >= MISSES_PER_WINDOW && hidden === null) {
    await bump(ctx.env.DB, k.hide, now);
    await kioskLookupLocked(ctx, kiosk, HIDE_MS);
  }
}

/**
 * A Find me or code miss. K4b calls this for a wrong guest code too: one count per device, both paths.
 * @public
 */
export async function recordKioskMiss(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  const now = ctx.clock.now();
  const id = scannerIdOf(actor);
  await bump(ctx.env.DB, keys(id).miss, now);
  await settleMisses(ctx, actor, now);
}

export interface MissReservation {
  /** Over a limit: the lookup does not run and the reservation is already given back. */
  refused: boolean;
  at: number;
}

/**
 * Takes a miss before the lookup so parallel lookups each count and none passes the limits: more than
 * 3 in 60 s or 30 in 10 min refuse. A hit gives it back (`refundKioskMiss`); a miss keeps it.
 */
export async function reserveKioskMiss(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<MissReservation> {
  const now = ctx.clock.now();
  const id = scannerIdOf(actor);
  const k = keys(id);
  await bump(ctx.env.DB, k.miss, now);
  const [recent, window] = await Promise.all([
    countSince(ctx.env.DB, k.miss, now - LOCK_MS),
    countSince(ctx.env.DB, k.miss, now - HIDE_MS),
  ]);
  if (recent > LOCK_AFTER_MISSES || window > MISSES_PER_WINDOW) {
    await bump(ctx.env.DB, k.miss, now, -1);
    return { refused: true, at: now };
  }
  return { refused: false, at: now };
}

export async function refundKioskMiss(
  ctx: ServiceContext,
  actor: ScanActor,
  at: number,
): Promise<void> {
  await bump(ctx.env.DB, keys(scannerIdOf(actor)).miss, at, -1);
}

/** The reservation stands as a miss: lock and hide marks follow. */
export async function settleKioskMiss(
  ctx: ServiceContext,
  actor: ScanActor,
  at: number,
): Promise<void> {
  await settleMisses(ctx, actor, at);
}

/** Every lookup counts, a hit too: 60 in any 10 minutes (a sliding window, one row per instant). */
export async function countKioskLookup(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  const now = ctx.clock.now();
  const key = keys(scannerIdOf(actor)).lookups;
  await bump(ctx.env.DB, key, now);
  const n = await countSince(ctx.env.DB, key, now - HIDE_MS);
  if (n > LOOKUPS_PER_WINDOW)
    throw new AppError('KIOSK_TOO_MANY_LOOKUPS', 429, 'Please see the desk.', {
      headers: { 'retry-after': String(Math.ceil(HIDE_MS / 1000)) },
    });
}
