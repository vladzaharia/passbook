import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { insertQuadRow, passesWithoutQuad, printsWithoutQuad } from './repo.ts';
import { planPassQuad, planPrintQuad, withQuadRetry } from './service.ts';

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
    const stored = await getPass(ctx.env.DB, row.id, job.orgId);
    if (!stored?.scanCodeDigest) continue;
    const pass = { id: row.id, orgId: job.orgId, mode: row.mode };
    const code = await scanCodeOf(ctx, stored);
    if (code === null) continue;
    await withQuadRetry(
      () => planPassQuad(ctx, pass, code),
      async (plan) => {
        const g = jobGrant(ctx, {
          purpose: 'org_mode.job.quad.backfill',
          job: 'quad.backfill',
          orgId: job.orgId,
          mode: row.mode,
          target: row.id,
          tables: ['pass_quad_codes'],
        });
        insertQuadRow(g, plan, ctx.clock.now(), stored.scanCodeDigest ?? undefined);
        await g.commit();
      },
    );
    made += 1;
  }
  const prints = await printsWithoutQuad(ctx.env.DB, job.orgId, PAGE);
  for (const print of prints) {
    await withQuadRetry(
      () => planPrintQuad(ctx, { ...print, orgId: job.orgId }),
      async (plan) => {
        const g = jobGrant(ctx, {
          purpose: 'org_mode.job.quad.backfill',
          job: 'quad.backfill',
          orgId: job.orgId,
          mode: print.mode,
          target: print.passId,
          tables: ['pass_quad_codes'],
        });
        insertQuadRow(g, plan, ctx.clock.now());
        await g.commit();
      },
    );
    made += 1;
  }
  ctx.log.info('quad.backfill', { orgId: job.orgId, made });
  const last = rows.at(-1);
  if ((rows.length === PAGE || prints.length === PAGE) && (last || job.after !== undefined))
    await ctx.env.JOBS.send({ ...job, after: last ? last.id : job.after });
}
