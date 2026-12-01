import { APIError } from '@anthropic-ai/sdk';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { getPlatformSettings } from '../../settings/service.ts';
import { loadRunImages } from '../images.ts';
import { createModelClient, type Message } from '../model/client.ts';
import { classify, type Outcome } from '../model/outcome.ts';
import { callCost } from '../model/pricing.ts';
import { buildRequest } from '../model/request.ts';
import { finishTurn, insertTurn } from '../repo-turns.ts';
import { callBudget, estimateInput, TURN_CAP, worstCaseOf } from './budget.ts';
import { assistantSeq, descriptionOf, historyOf, replySeq, textOf } from './messages.ts';
import { recordPhase } from './phase.ts';
import { principalLive } from './principal.ts';
import { getLoopRun, type LoopRun, listMessages, listTurns, putMessage } from './repo-loop.ts';
import {
  type AssistantRunParams,
  type End,
  type LoopDeps,
  OUT_OF_CREDITS,
  type TurnResult,
} from './types.ts';

const end = (e: End): TurnResult => ({ next: 'end', end: e });

/** A 429, 529 or 5xx is the provider's fault: the org pays nothing. Any other 4xx is ours. */
const upstream = (status: number) => status === 429 || status >= 500;

async function put(
  ctx: ServiceContext,
  p: AssistantRunParams,
  run: LoopRun,
  seq: number,
  role: 'assistant' | 'tool',
  content: unknown,
): Promise<void> {
  await putMessage(ctx.env.DB, {
    id: ctx.ids.id(),
    orgId: p.orgId,
    runId: p.runId,
    threadId: run.threadId,
    now: ctx.clock.now(),
    seq,
    role,
    content: JSON.stringify(content),
  });
}

/** What the response means for the run, and the reply slot it needs ("Continue." after a cut-off). */
async function resolve(
  ctx: ServiceContext,
  p: AssistantRunParams,
  run: LoopRun,
  turn: number,
  message: Pick<Message, 'stop_reason' | 'stop_details' | 'content'>,
  continued: boolean,
): Promise<TurnResult> {
  const outcome: Outcome = classify(message as Message, { continued });
  const text = textOf(message.content);
  switch (outcome.kind) {
    case 'refusal':
      return end({ outcome: 'refused', stopReason: 'refusal' });
    case 'truncated':
      return end({ outcome: 'capped', stopReason: 'max_tokens', apply: true });
    case 'continue': {
      // The cut-off message was stored without its half-written tool calls; with nothing left there is
      // nothing to continue from.
      if (message.content.length === 0)
        return end({ outcome: 'capped', stopReason: 'max_tokens', apply: true });
      await put(ctx, p, run, replySeq(turn), 'tool', [{ type: 'text', text: 'Continue.' }]);
      return { next: 'continue' };
    }
    case 'question':
      await recordPhase(ctx, p.orgId, p.runId, 'drafting', { interim: text });
      return end({ outcome: 'question', stopReason: 'end_turn' });
    case 'stopped':
      return end({ outcome: 'failed', stopReason: outcome.reason });
    case 'tools':
      if (text) await recordPhase(ctx, p.orgId, p.runId, 'drafting', { interim: text });
      return { next: 'tools' };
  }
}

/**
 * One model call (architecture 2a `turn-n`). A replayed step finds its turn rows and answers from them
 * without calling again, so it never pays twice. Checks, in order: the run is open, the principal still
 * holds, the turn cap, the kill switch, the reservation.
 */
export async function runTurn(
  ctx: ServiceContext,
  deps: LoopDeps,
  p: AssistantRunParams,
  turn: number,
  continued: boolean,
  orgContext: string,
): Promise<TurnResult> {
  const db = ctx.env.DB;
  const run = await getLoopRun(db, p.orgId, p.runId);
  if (!run?.open) return { next: 'stop' };
  const [turns, rows] = await Promise.all([
    listTurns(db, p.orgId, p.runId),
    listMessages(db, p.orgId, p.runId),
  ]);
  const images = await loadRunImages(ctx, p.orgId, p.runId);
  const estInput = estimateInput(
    turns,
    rows,
    orgContext.length + descriptionOf(rows).length + images.length * 4000,
  );

  const mine = turns.filter((t) => t.turn === turn);
  if (mine.length > 0) {
    const ok = mine.find((t) => t.state === 'ok');
    const stored = rows.find((m) => m.seq === assistantSeq(turn));
    if (ok && stored)
      return resolve(
        ctx,
        p,
        run,
        turn,
        {
          stop_reason: ok.stopReason as Message['stop_reason'],
          stop_details: null,
          content: JSON.parse(stored.content) as Message['content'],
        },
        continued,
      );
    if (mine.some((t) => t.state === 'calling' || t.state === 'ok'))
      return end({
        outcome: 'crashed',
        stopReason: 'crash',
        worstCaseMicros: worstCaseOf(estInput, null),
      });
    return end({ outcome: 'upstream_error', stopReason: 'upstream' });
  }

  if (!(await principalLive(ctx, p.orgId, p.runId, run)))
    return end({ outcome: 'failed', stopReason: 'principal' });
  if (turn > TURN_CAP[run.kind])
    return end({ outcome: 'capped', stopReason: 'turn_cap', apply: true });
  if (!(await getPlatformSettings(ctx))['ai.enabled'])
    return end({ outcome: 'killed', stopReason: 'kill_switch' });
  const { maxTokens } = callBudget(run.reservedCredits, turns, estInput);
  if (maxTokens === null)
    return end({
      outcome: 'capped',
      stopReason: 'reservation',
      apply: true,
      interim: OUT_OF_CREDITS,
    });

  await recordPhase(ctx, p.orgId, p.runId, 'drafting');
  const client = createModelClient(ctx.env, {
    log: ctx.log,
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
    beforeAttempt: (attempt) => insertTurn(db, p.orgId, p.runId, turn, attempt, ctx.clock.now()),
    onAttempt: async ({ n, status, message }) => {
      if (message) {
        const usage = message.usage;
        const costMicros = callCost(message.model, usage, ctx.log);
        // A cut-off response keeps no half-written tool call: it could never be answered.
        const content =
          message.stop_reason === 'max_tokens'
            ? message.content.filter((b) => b.type !== 'tool_use')
            : message.content;
        await put(ctx, p, run, assistantSeq(turn), 'assistant', content);
        await finishTurn(db, p.orgId, p.runId, turn, n, {
          state: 'ok',
          model: message.model,
          inputTokens: usage.input_tokens ?? 0,
          outputTokens: usage.output_tokens ?? 0,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
          costMicros,
          stopReason: message.stop_reason,
          now: ctx.clock.now(),
        });
        ctx.log.info('ai.call.ok', {
          orgId: p.orgId,
          runId: p.runId,
          turn,
          model: message.model,
          inputTokens: usage.input_tokens ?? 0,
          outputTokens: usage.output_tokens ?? 0,
          costMicros,
          stopReason: message.stop_reason,
        });
      } else if (status !== null) {
        // An HTTP error response is never billed. A call with no status (a dropped connection) is left
        // `calling`: its usage is unknown and settle books its worst case to the platform.
        await finishTurn(db, p.orgId, p.runId, turn, n, {
          state: 'error',
          model: null,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costMicros: 0,
          stopReason: `http_${status}`,
          now: ctx.clock.now(),
        });
      }
    },
  });

  let message: Message;
  try {
    message = await client.create(
      buildRequest({
        orgContext,
        description: descriptionOf(rows),
        images: images.map((i) => i.modelBase64),
        turns: historyOf(rows),
        maxTokens,
      }),
    );
  } catch (error) {
    if (error instanceof APIError && error.status !== undefined) {
      ctx.log.error('ai.call.error', {
        orgId: p.orgId,
        runId: p.runId,
        turn,
        code: 'AI_CALL_ERROR',
        status: error.status,
      });
      return upstream(error.status)
        ? end({ outcome: 'upstream_error', stopReason: `http_${error.status}` })
        : end({ outcome: 'failed', stopReason: `http_${error.status}` });
    }
    ctx.log.error('ai.call.error', {
      orgId: p.orgId,
      runId: p.runId,
      turn,
      code: 'AI_CALL_UNKNOWN',
    });
    return end({
      outcome: 'crashed',
      stopReason: 'crash',
      worstCaseMicros: worstCaseOf(estInput, maxTokens),
    });
  }
  const stored = (await listMessages(db, p.orgId, p.runId)).find(
    (m) => m.seq === assistantSeq(turn),
  );
  const content = stored ? (JSON.parse(stored.content) as Message['content']) : message.content;
  return resolve(
    ctx,
    p,
    run,
    turn,
    { stop_reason: message.stop_reason, stop_details: message.stop_details, content },
    continued,
  );
}
