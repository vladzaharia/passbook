import type { Clock } from '../platform/clock.ts';
import type { AppEnv } from '../platform/env.ts';
import { createJobContext } from '../platform/service-context.ts';

/** The assistant run's job context; workflows own the job brand. */
export function assistantRunContext(
  env: AppEnv,
  params: { runId: string },
  exec?: ExecutionContext,
  clock?: Clock,
) {
  return createJobContext(env, 'assistant-run', {
    ...(exec ? { ctx: exec } : {}),
    ...(clock ? { clock } : {}),
    base: { workflow: 'assistant-run', runId: params.runId },
  });
}
