import type { ServiceContext } from '../../platform/service-context.ts';
import { recordCronRun } from '../status/cron.ts';
import {
  deleteThreads,
  idsOfThreadsActiveBefore,
  idsOfThreadsBefore,
  purgeThreadText,
} from './repo-budget.ts';

const DAY_MS = 86_400_000;
export const TEXT_DAYS = 30;
export const METADATA_DAYS = 396;
const BATCH = 80;
const MAX_BATCHES = 20;

/** Daily hook `ai.retention`: text 30 days after thread activity, then metadata after 13 months. */
export async function dailyAssistantRetention(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  let purged = 0;
  let deleted = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const ids = await idsOfThreadsBefore(db, now - TEXT_DAYS * DAY_MS, BATCH);
    await purgeThreadText(db, ids, now);
    purged += ids.length;
    if (ids.length < BATCH) break;
  }
  for (let i = 0; i < MAX_BATCHES; i++) {
    const ids = await idsOfThreadsActiveBefore(db, now - METADATA_DAYS * DAY_MS, BATCH);
    await deleteThreads(db, ids);
    deleted += ids.length;
    if (ids.length < BATCH) break;
  }
  ctx.log.info('ai.retention', { purged, deleted });
  await recordCronRun(ctx, 'daily');
}
