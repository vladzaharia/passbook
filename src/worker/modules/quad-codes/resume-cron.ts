import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { staleOpenResets, touchReset } from './repo-reset.ts';
import { RESET_STALE_MS } from './reset.ts';

const PER_TICK = 20;

/** Queues every run that no page has touched for 15 minutes again from its cursor; a page that moved it first wins. */
export async function resumeStaleQuadResets(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  for (const open of await staleOpenResets(ctx.env.DB, now - RESET_STALE_MS, PER_TICK)) {
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.quad.reset_progress',
      job: 'quad.reset',
      orgId: open.orgId,
      mode: open.mode,
      target: open.id,
      tables: ['quad_resets'],
    });
    touchReset(g, open.id, open.updatedAt, now);
    if (!(await g.commit())[0]?.meta.changes) continue;
    await ctx.env.JOBS.send({
      kind: 'quad.reset',
      orgId: open.orgId,
      resetId: open.id,
      after: open.cursor,
    });
    ctx.log.info('quad.reset_resumed', { orgId: open.orgId, resetId: open.id });
  }
}
