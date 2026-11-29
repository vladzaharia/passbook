import type { ServiceContext } from '../../../platform/service-context.ts';
import { type Phase, writePhase } from './repo-loop.ts';

export type { Phase };

const INTERIM_MAX = 280;

/**
 * Writes where a run is (architecture 2g): the phase, a short plain detail (a blueprint name, an issue
 * count) and the model's latest interim sentence, trimmed. AI6 maps this to the tracked operation.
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
}
