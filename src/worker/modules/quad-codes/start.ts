import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';

/** System flag: the backfill of existing passes and prints was queued. */
export const QUAD_BACKFILL_QUEUED = 'quad.backfillQueued';

/**
 * Minute hook, once per deployment: queues `quad.backfill` for every org, then marks itself done. The flag is
 * written after the sends, so a failed send repeats the hook; the job skips a pass or print that has its row.
 */
export async function startQuadBackfill(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  if ((await readSystemValue(db, QUAD_BACKFILL_QUEUED)) === true) return;
  const orgs = await all<{ id: string }>(db, 'SELECT id FROM orgs ORDER BY id');
  for (const org of orgs)
    await ctx.env.JOBS.send({ kind: 'quad.backfill', orgId: org.id, after: '' });
  await writeSystemValue(db, QUAD_BACKFILL_QUEUED, true, ctx.clock.now());
  ctx.log.info('quad.backfill_queued', { orgs: orgs.length });
}
