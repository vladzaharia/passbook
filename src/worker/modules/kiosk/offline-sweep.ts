import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { claimOffline, OFFLINE_BATCH } from './repo-status-feed.ts';

/** Two missed 30 s beats. */
export const OFFLINE_AFTER_MS = 75_000;
const MAX_BATCHES = 5;

/** Per minute: each kiosk or screen silent for 75 s goes offline once; the heartbeat that returns clears it. */
export async function sweepKioskOffline(ctx: ServiceContext): Promise<void> {
  try {
    const now = ctx.clock.now();
    for (let i = 0; i < MAX_BATCHES; i++)
      if ((await claimOffline(ctx.env.DB, now, now - OFFLINE_AFTER_MS)) < OFFLINE_BATCH) return;
  } catch (error) {
    ctx.log.error('kiosk.offline_sweep.failed', {
      code: 'KIOSK_OFFLINE_SWEEP_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unclassified',
    });
  }
}
