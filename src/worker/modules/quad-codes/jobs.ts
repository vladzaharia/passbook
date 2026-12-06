import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { insertQuadRow, passesWithoutQuad } from './repo.ts';
import { planPassQuad } from './service.ts';

const PAGE = 25;

/**
 * One page of an org's passes with no QuadCode row: each gets one, derived from its scan code. The next page is
 * queued after the last id. A pass whose row a rotation or create wrote first is skipped by the insert guard.
 */
export async function handleQuadBackfill(
  job: JobOf<'quad.backfill'>,
  ctx: ServiceContext,
): Promise<void> {
  const rows = await passesWithoutQuad(ctx.env.DB, job.orgId, job.after, PAGE);
  let made = 0;
  for (const row of rows) {
    const pass = { id: row.id, orgId: job.orgId, mode: row.mode, scanCode: row.scanCode };
    const code = await scanCodeOf(ctx, pass);
    if (code === null || row.scanCode === null) continue;
    const plan = await planPassQuad(ctx, pass, code);
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.quad.backfill',
      job: 'quad.backfill',
      orgId: job.orgId,
      mode: row.mode,
      target: row.id,
      tables: ['pass_quad_codes'],
    });
    insertQuadRow(g, plan, ctx.clock.now(), row.scanCode);
    await g.commit();
    made += 1;
  }
  ctx.log.info('quad.backfill', { orgId: job.orgId, made });
  const last = rows.at(-1);
  if (rows.length === PAGE && last) await ctx.env.JOBS.send({ ...job, after: last.id });
}
