import type { ServiceContext } from '../../platform/service-context.ts';
import { estimateInput, worstCaseOf } from './loop/budget.ts';
import { endOperation } from './loop/phase.ts';
import { listMessages, listTurns } from './loop/repo-loop.ts';
import { listStuckRuns } from './repo-runs.ts';
import { settleRunClosing } from './settle.ts';

/** An open run that took no step (each phase change bumps `updated_at`) for this long was lost. */
const STUCK_AFTER_MS = 30 * 60_000;
const BATCH = 20;

/**
 * Minute hook `ai.stuck_runs`: closes a run whose Workflow died as `crashed`. The org pays nothing and a
 * call left open is booked to the platform at its worst case, so a lost run cannot lock the org out.
 * One run that cannot be settled is logged and skipped, so it never blocks the rest.
 */
export async function sweepStuckRuns(ctx: ServiceContext): Promise<void> {
  const stuck = await listStuckRuns(ctx.env.DB, ctx.clock.now() - STUCK_AFTER_MS, BATCH);
  for (const { orgId, id } of stuck) {
    try {
      const [turns, rows] = await Promise.all([
        listTurns(ctx.env.DB, orgId, id),
        listMessages(ctx.env.DB, orgId, id),
      ]);
      const { row: run, closed } = await settleRunClosing(ctx, {
        orgId,
        runId: id,
        outcome: 'crashed',
        stopReason: 'stuck',
        worstCaseMicros: worstCaseOf(estimateInput(turns, rows, 0), null),
      });
      // The Workflow settled it first: nothing to report.
      if (!closed) continue;
      ctx.log.error('ai.run.stuck', { orgId, runId: run.id, code: 'AI_RUN_STUCK' });
      await endOperation(ctx, orgId, id, false);
    } catch {
      ctx.log.error('ai.run.stuck_sweep_failed', { orgId, runId: id, code: 'AI_RUN_STUCK_SWEEP' });
    }
  }
}
