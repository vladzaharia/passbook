import type { ServiceContext } from '../../platform/service-context.ts';
import { recordCronRun } from '../status/cron.ts';
import {
  deleteThreads,
  idsOfThreadsActiveBefore,
  idsOfThreadsBefore,
  purgeThreadText,
} from './repo-budget.ts';
import { deleteImageRows, expiredImages, knownKeys } from './repo-images.ts';

const DAY_MS = 86_400_000;
export const TEXT_DAYS = 30;
export const METADATA_DAYS = 396;
/** An upload no run claimed is dropped after a day. */
const UNCLAIMED_MS = DAY_MS;
const BATCH = 80;
const MAX_BATCHES = 20;

/** D13: a run's images last as long as the run. Objects go first, so a failed delete retries next day. */
async function purgeImages(ctx: ServiceContext, now: number): Promise<number> {
  let n = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const rows = await expiredImages(ctx.env.DB, now - UNCLAIMED_MS, BATCH);
    if (rows.length === 0) break;
    await ctx.env.BUCKET.delete(rows.map((r) => r.r2_key));
    await deleteImageRows(
      ctx.env.DB,
      rows.map((r) => r.id),
    );
    n += rows.length;
    if (rows.length < BATCH) break;
  }
  return n;
}

/** Objects with no row (a crash between the two writes) older than a day, found by prefix. */
async function purgeOrphanObjects(ctx: ServiceContext, now: number): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const page = await ctx.env.BUCKET.list({ prefix: 'assistant-images/', limit: BATCH, cursor });
    const old = page.objects.filter((o) => o.uploaded.getTime() < now - UNCLAIMED_MS);
    const known = await knownKeys(
      ctx.env.DB,
      old.map((o) => o.key),
    );
    const orphans = old.filter((o) => !known.has(o.key)).map((o) => o.key);
    if (orphans.length > 0) await ctx.env.BUCKET.delete(orphans);
    n += orphans.length;
    if (!page.truncated) break;
    cursor = page.cursor;
  }
  return n;
}

/** Daily hook `ai.retention`: text 30 days after thread activity, then metadata after 13 months. */
export async function dailyAssistantRetention(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const images = (await purgeImages(ctx, now)) + (await purgeOrphanObjects(ctx, now));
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
  ctx.log.info('ai.retention', { purged, deleted, images });
  await recordCronRun(ctx, 'daily');
}
