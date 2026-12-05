import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { chargesOrg } from './refund.ts';
import { getRun, type RunOutcome, type RunRow } from './repo-runs.ts';
import { closeRun } from './repo-turns.ts';

export interface SettleInput {
  orgId: string;
  runId: string;
  outcome: RunOutcome;
  stopReason?: string | null;
  /** The worst case of a call whose usage is unknown: it goes to the platform budget, not to the org. */
  worstCaseMicros?: number;
}

/**
 * Closes the run: the org pays by the refund table, the platform books the real cost. The `ai_runs_usage`
 * trigger writes the org's usage; no counter is bumped here. Settling a closed run returns it unchanged.
 */
export async function settleRun(ctx: ServiceContext, input: SettleInput): Promise<RunRow> {
  return (await settleRunClosing(ctx, input)).row;
}

/** `settleRun`, and whether this call closed the row (false: it was already closed). */
export async function settleRunClosing(
  ctx: ServiceContext,
  input: SettleInput,
): Promise<{ row: RunRow; closed: boolean }> {
  const db = ctx.env.DB;
  const closed = await closeRun(db, input.orgId, input.runId, {
    outcome: input.outcome,
    stopReason: input.stopReason ?? null,
    charge: chargesOrg(input.outcome),
    worstCaseMicros: input.worstCaseMicros ?? 0,
    now: ctx.clock.now(),
  });
  const row = closed ?? (await getRun(db, input.orgId, input.runId));
  if (!row) throw new NotFoundError('Run not found.');
  if (closed && row.costMicros > row.reservedCredits * 10_000)
    ctx.log.error('ai.run.over_reservation', {
      orgId: row.orgId,
      runId: row.id,
      code: 'AI_OVER_RESERVATION',
      costMicros: row.costMicros,
      reservedCredits: row.reservedCredits,
    });
  if (closed)
    ctx.log.info('ai.run.settle', {
      orgId: row.orgId,
      runId: row.id,
      outcome: row.status,
      credits: row.creditsCharged,
      costMicros: row.costMicros,
      turns: row.turns,
    });
  return { row, closed: closed !== null };
}
