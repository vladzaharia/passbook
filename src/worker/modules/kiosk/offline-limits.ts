import { bump } from '../../platform/counters.ts';
import { RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';

const WINDOW_MS = 60_000;
/** A kiosk downloads a list in pages and uploads in chunks of 50; these are far above a healthy device. */
export const KIOSK_OFFLINE_PER_MINUTE = { roster: 60, batch: 30 } as const;

/** Counts one call against the device for this minute (fixed window); throws RATE_LIMITED past the cap. */
export async function countKioskOffline(
  ctx: ServiceContext,
  actor: ScanActor,
  kind: keyof typeof KIOSK_OFFLINE_PER_MINUTE,
): Promise<void> {
  const now = ctx.clock.now();
  const window = now - (now % WINDOW_MS);
  const n = await bump(ctx.env.DB, `kiosk-offline:${kind}:${actor.actorKey}`, window);
  if (n > KIOSK_OFFLINE_PER_MINUTE[kind])
    throw new RateLimitedError(
      Math.ceil((window + WINDOW_MS - now) / 1000),
      'Too many requests. Try again in a minute.',
    );
}
