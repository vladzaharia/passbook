import { AppError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { chargesOrg } from '../refund.ts';
import { runImageRows } from '../repo-images.ts';
import { startRun } from '../repo-runs.ts';
import { settleRun } from '../settle.ts';
import { applyCreate } from '../tools/index.ts';
import { LINK_UNCONFIRMED } from '../tools/link-gate.ts';
import { estimateInput, worstCaseOf } from './budget.ts';
import { buildOrgContext } from './context.ts';
import { endOperation, recordPhase } from './phase.ts';
import { principalLive, scopeOf } from './principal.ts';
import { getLoopRun, listMessages, listTurns } from './repo-loop.ts';
import {
  type ApplyStep,
  type AssistantRunParams,
  type ContextResult,
  type End,
  type LoopDeps,
  OUT_OF_CREDITS,
} from './types.ts';

/** `context` (architecture 2a): opens the run and builds the volatile half of the first message. */
export async function runContext(
  ctx: ServiceContext,
  p: AssistantRunParams,
): Promise<ContextResult> {
  const run = await getLoopRun(ctx.env.DB, p.orgId, p.runId);
  if (!run?.open) return { next: 'stop' };
  if (!(await principalLive(ctx, p.orgId, p.runId, run)))
    return { next: 'end', end: { outcome: 'failed', stopReason: 'principal' } };
  await startRun(ctx.env.DB, p.orgId, p.runId, ctx.clock.now());
  await recordPhase(ctx, p.orgId, p.runId, 'reading');
  const images = (await runImageRows(ctx.env.DB, p.orgId, p.runId)).map((r, i) => ({
    name: `image${i + 1}.png`,
    width: r.width,
    height: r.height,
  }));
  return { next: 'go', orgContext: await buildOrgContext(ctx, p.orgId, run, images) };
}

/**
 * `apply` (architecture 2a): a create run's deterministic apply, never a model call. The principal is
 * proven again first. A run that stopped for credits keeps its draft: applied if it is valid, else the
 * run ends saying it ran out. A finished run whose apply is refused failed on our side (0 credits).
 */
export async function runApply(
  ctx: ServiceContext,
  deps: LoopDeps,
  p: AssistantRunParams,
  ending: End,
): Promise<ApplyStep> {
  const run = await getLoopRun(ctx.env.DB, p.orgId, p.runId);
  if (!run?.open) return { next: 'stop' };
  if (run.kind !== 'create') return { next: 'end', end: ending };
  if (!(await principalLive(ctx, p.orgId, p.runId, run)))
    return { next: 'end', end: { outcome: 'failed', stopReason: 'principal' } };
  const scope = scopeOf(ctx, p.orgId, p.runId, run);
  if (!scope) return { next: 'end', end: { outcome: 'failed', stopReason: 'principal' } };
  await recordPhase(ctx, p.orgId, p.runId, 'making');
  try {
    await (deps.apply ?? applyCreate)(ctx, scope);
    return { next: 'end', end: ending };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.warn('ai.apply.refused', { orgId: p.orgId, runId: p.runId, code: error.code });
    if (error.code === LINK_UNCONFIRMED)
      return { next: 'end', end: { outcome: 'question', stopReason: 'link_unconfirmed' } };
    // A stopped run keeps its charge for the calls it made; only the missing draft is told.
    return ending.outcome === 'capped'
      ? { next: 'end', end: { ...ending, interim: ending.interim ?? OUT_OF_CREDITS } }
      : { next: 'end', end: { outcome: 'failed', stopReason: error.code } };
  }
}

/** `settle`: the end, through AI3. `ready` is written first because only an open run takes a phase. */
export async function runSettle(
  ctx: ServiceContext,
  p: AssistantRunParams,
  ending: End,
): Promise<void> {
  await recordPhase(
    ctx,
    p.orgId,
    p.runId,
    'ready',
    ending.interim ? { interim: ending.interim } : {},
  );
  await settleRun(ctx, {
    orgId: p.orgId,
    runId: p.runId,
    outcome: ending.outcome,
    stopReason: ending.stopReason,
    ...(ending.worstCaseMicros ? { worstCaseMicros: ending.worstCaseMicros } : {}),
  });
  await endOperation(ctx, p.orgId, p.runId, chargesOrg(ending.outcome));
}

/** An error the loop did not expect: the org pays nothing, a call left open is booked at its worst case. */
export async function runFail(ctx: ServiceContext, p: AssistantRunParams): Promise<void> {
  const [turns, rows] = await Promise.all([
    listTurns(ctx.env.DB, p.orgId, p.runId),
    listMessages(ctx.env.DB, p.orgId, p.runId),
  ]);
  await settleRun(ctx, {
    orgId: p.orgId,
    runId: p.runId,
    outcome: 'failed',
    stopReason: 'error',
    worstCaseMicros: worstCaseOf(estimateInput(turns, rows, 0), null),
  });
  await endOperation(ctx, p.orgId, p.runId, false);
}
