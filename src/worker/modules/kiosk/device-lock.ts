import { bump } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { MISSES_PER_WINDOW } from '../scan/misses.ts';
import { countSince, latestStart } from './repo-lookup-limits.ts';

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
  if (!actor.scanner) throw new Error('A kiosk limit needs a device.');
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

/** A Find me or code miss. K4b calls this for a wrong guest code too: one count per device, both paths. */
export async function recordKioskMiss(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  const now = ctx.clock.now();
  const k = keys(scannerIdOf(actor));
  await bump(ctx.env.DB, k.miss, now);
  const [recent, window, locked, hidden] = await Promise.all([
    countSince(ctx.env.DB, k.miss, now - LOCK_MS),
    countSince(ctx.env.DB, k.miss, now - HIDE_MS),
    latestStart(ctx.env.DB, k.lock, now - LOCK_MS),
    latestStart(ctx.env.DB, k.hide, now - HIDE_MS),
  ]);
  if (recent >= LOCK_AFTER_MISSES && locked === null) await bump(ctx.env.DB, k.lock, now);
  if (window >= MISSES_PER_WINDOW && hidden === null) await bump(ctx.env.DB, k.hide, now);
}

/** Every lookup counts, a hit too: 60 per 10 minutes. */
export async function countKioskLookup(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  const now = ctx.clock.now();
  const window = now - (now % HIDE_MS);
  const n = await bump(ctx.env.DB, keys(scannerIdOf(actor)).lookups, window);
  if (n > LOOKUPS_PER_WINDOW)
    throw new AppError('KIOSK_TOO_MANY_LOOKUPS', 429, 'Please see the desk.', {
      headers: { 'retry-after': String(Math.ceil((window + HIDE_MS - now) / 1000)) },
    });
}
