import type { ServiceContext } from '../../platform/service-context.ts';
import { claimOffline } from './repo-status-feed.ts';
import { emitKioskStatus } from './status-events.ts';

/** Two missed 30 s beats. */
export const OFFLINE_AFTER_MS = 75_000;

/** Per minute: each kiosk silent for 75 s goes offline once; the heartbeat that returns clears it. */
export async function sweepKioskOffline(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  const gone = await claimOffline(ctx.env.DB, now, now - OFFLINE_AFTER_MS);
  for (const row of gone)
    await emitKioskStatus(
      ctx,
      { scannerId: row.scanner_id, orgId: row.org_id, mode: row.mode },
      'offline',
    );
}
