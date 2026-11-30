import { AppError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { progressOf } from '../../operations/progress.ts';
import { runOperationId } from '../repo-ops.ts';
import { type Phase, writePhase } from './repo-loop.ts';

export type { Phase };

const INTERIM_MAX = 280;
const ORDER: readonly Phase[] = ['reading', 'choosing', 'drafting', 'checking', 'making', 'ready'];

/**
 * Writes where a run is (architecture 2g): the phase, a short plain detail (a blueprint name, an issue
 * count) and the model's latest interim sentence, trimmed. The run's tracked operation `assistant.run`
 * follows: earlier phases are done, the current one runs.
 */
export async function recordPhase(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  phase: Phase,
  extra: { detail?: string | null; interim?: string | null } = {},
): Promise<void> {
  const interim = extra.interim?.trim().slice(0, INTERIM_MAX) || null;
  await writePhase(ctx.env.DB, orgId, runId, phase, extra.detail ?? null, interim, ctx.clock.now());
  const opId = await runOperationId(ctx.env.DB, orgId, runId);
  if (!opId) return;
  const progress = progressOf(ctx, opId, 1);
  for (const earlier of ORDER.slice(0, ORDER.indexOf(phase))) await progress.step(earlier).done();
  progress.step(phase);
}

/** The run is over: its tracked operation succeeds when the run reached a result, else fails. */
export async function endOperation(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  ok: boolean,
): Promise<void> {
  const opId = await runOperationId(ctx.env.DB, orgId, runId);
  if (!opId) return;
  const progress = progressOf(ctx, opId, 1);
  if (ok) await progress.succeed();
  else await progress.fail(new AppError('AI_RUN_FAILED', 500, 'The assistant could not finish.'));
}
