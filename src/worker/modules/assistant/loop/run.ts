import type { WorkflowStep } from 'cloudflare:workers';
import type { AppEnv } from '../../../platform/env.ts';
import { createJobContext } from '../../../platform/service-context.ts';
import { runApply, runContext, runFail, runSettle } from './lifecycle.ts';
import { runTools } from './tools-step.ts';
import { runTurn } from './turn.ts';
import type { AssistantRunParams, End, LoopDeps } from './types.ts';

type StepLike = Pick<WorkflowStep, 'do'>;

/** A model call is paid for: a retried step would pay again, so it never retries (it replays from its rows). */
const ONCE = { retries: { limit: 0, delay: '1 second' } } as const;
const TOOLS = { retries: { limit: 2, delay: '2 seconds', backoff: 'exponential' } } as const;

/**
 * context -> (turn-n -> tools-n)* -> apply -> settle (architecture 2a). Every step starts by proving the
 * run is still open and its principal still holds, and ends in a small result; the run's own rows hold
 * the conversation. An end the loop did not plan settles as `failed` and rethrows.
 */
export async function runAssistant(
  env: AppEnv,
  params: AssistantRunParams,
  step: StepLike,
  exec?: ExecutionContext,
  deps: LoopDeps = {},
): Promise<void> {
  const ctx = createJobContext(env, 'assistant-run', {
    ...(exec ? { ctx: exec } : {}),
    ...(deps.clock ? { clock: deps.clock } : {}),
    base: { workflow: 'assistant-run', runId: params.runId },
  });
  try {
    const opened = await step.do('context', ONCE, () => runContext(ctx, params));
    if (opened.next === 'stop') return;
    let ending: End | null = opened.next === 'end' ? opened.end : null;
    let continued = false;
    for (let turn = 1; !ending; turn++) {
      const orgContext = opened.next === 'go' ? opened.orgContext : '';
      const called = await step.do(`turn-${turn}`, ONCE, () =>
        runTurn(ctx, deps, params, turn, continued, orgContext),
      );
      if (called.next === 'stop') return;
      if (called.next === 'end') ending = called.end;
      continued = called.next === 'continue';
      if (called.next !== 'tools') continue;
      const used = await step.do(`tools-${turn}`, TOOLS, () => runTools(ctx, deps, params, turn));
      if (used.next === 'stop') return;
      if (used.next === 'end') ending = used.end;
    }
    if (ending.apply) {
      const made = await step.do('apply', ONCE, () => runApply(ctx, deps, params, ending as End));
      if (made.next === 'stop') return;
      ending = made.end;
    }
    const settled = ending;
    await step.do('settle', ONCE, () => runSettle(ctx, params, settled));
    ctx.log.info('ai.run.end', {
      orgId: params.orgId,
      runId: params.runId,
      stopReason: settled.stopReason,
    });
  } catch (error) {
    ctx.log.error('ai.run.error', {
      orgId: params.orgId,
      runId: params.runId,
      code: 'AI_RUN_FAILED',
    });
    await step.do('fail', ONCE, () => runFail(ctx, params));
    throw error;
  }
}
