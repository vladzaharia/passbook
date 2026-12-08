import type { JobOf } from '../../jobs/types.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { parseKekVersion } from '../../platform/mac-key-config.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { countOnMaster, reseedRolling, rowsOnMaster } from './repo-rolling-reseed.ts';
import { prepareRollingSeed } from './rolling-keys.ts';

const PAGE = 25;
const LEASE = 'passes.rollingReseedLease';
/** A chain that has not logged a page for this long is taken as dead and the cron may start another. */
const LEASE_MS = 10 * 60_000;

/**
 * Cron `passes.rolling_reseed`: while the secret `ROLLING_RESEED=<version>` is set and seeds remain on that
 * master version, queues the re-seed unless a chain moved a page in the last ten minutes (every page renews the
 * lease). The version must not be the ring's current one.
 */
export async function startRollingReseed(ctx: ServiceContext): Promise<void> {
  const version = parseKekVersion((ctx.env as { ROLLING_RESEED?: unknown }).ROLLING_RESEED);
  if (version === null) return;
  const ring = await loadKekRing(ctx.env);
  if (version === ring.current || (await countOnMaster(ctx.env.DB, version)) === 0) return;
  const now = ctx.clock.now();
  const lease = await readSystemValue(ctx.env.DB, LEASE);
  if (typeof lease === 'number' && now - lease < LEASE_MS) return;
  await writeSystemValue(ctx.env.DB, LEASE, now, now);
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
    const plan = await prepareRollingSeed(ctx, ring, row.orgId, row.passId, row.mode);
    const applied = await reseedRolling(ctx.env.DB, plan, {
      orgId: row.orgId,
      mode: row.mode,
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
  if (rows.length === PAGE && last) {
    if (!job.orgId) await writeSystemValue(ctx.env.DB, LEASE, ctx.clock.now(), ctx.clock.now());
    await ctx.env.JOBS.send({ ...job, after: last.passId });
    return;
  }
  if (!job.orgId) await writeSystemValue(ctx.env.DB, LEASE, 0, ctx.clock.now());
  ctx.log.info('passes.rolling_reseed_done', {
    fromVersion: job.fromVersion,
    toVersion: ring.current,
    left: await countOnMaster(ctx.env.DB, job.fromVersion),
    ...(job.orgId ? { orgId: job.orgId } : {}),
  });
}
