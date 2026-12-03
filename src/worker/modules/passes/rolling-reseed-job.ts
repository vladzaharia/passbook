import type { JobOf } from '../../jobs/types.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { parseKekVersion } from '../../platform/mac-key-config.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { countOnMaster, reseedRolling, rowsOnMaster } from './repo-rolling-reseed.ts';
import { prepareRollingSeed } from './rolling-keys.ts';

const PAGE = 25;

/**
 * Cron `passes.rolling_reseed`: while the secret `ROLLING_RESEED=<version>` is set and seeds remain on that
 * master version, queues the re-seed. The version must not be the ring's current one.
 */
export async function startRollingReseed(ctx: ServiceContext): Promise<void> {
  const version = parseKekVersion((ctx.env as { ROLLING_RESEED?: unknown }).ROLLING_RESEED);
  if (version === null) return;
  const ring = await loadKekRing(ctx.env);
  if (version === ring.current || (await countOnMaster(ctx.env.DB, version)) === 0) return;
  await ctx.env.JOBS.send({ kind: 'passes.rolling_reseed', fromVersion: version, after: '' });
}

/**
 * One page of rolling seeds moved off master `fromVersion` (an org's, or all): each gets a fresh seed under
 * the ring's current version, and its marks clear with the new handle. Then the next page is queued. A row that
 * a scan code rotation moved first is left alone. Wallet passes carrying the old code need reissuing.
 */
export async function handleRollingReseed(
  job: JobOf<'passes.rolling_reseed'>,
  ctx: ServiceContext,
): Promise<void> {
  const ring = await loadKekRing(ctx.env);
  if (job.fromVersion === ring.current) return;
  const rows = await rowsOnMaster(ctx.env.DB, job.fromVersion, job.orgId, job.after, PAGE);
  let moved = 0;
  for (const row of rows) {
    const plan = await prepareRollingSeed(ctx, ring, row.orgId, row.passId);
    const applied = await reseedRolling(ctx.env.DB, plan, {
      oldHandleRef: row.handleRef,
      oldVersion: job.fromVersion,
      now: ctx.clock.now(),
    });
    if (applied) moved += 1;
  }
  ctx.log.info('passes.rolling_reseed', {
    fromVersion: job.fromVersion,
    toVersion: ring.current,
    moved,
    ...(job.orgId ? { orgId: job.orgId } : {}),
  });
  const last = rows.at(-1);
  if (rows.length === PAGE && last) await ctx.env.JOBS.send({ ...job, after: last.passId });
}
