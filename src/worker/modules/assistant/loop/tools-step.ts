import type Anthropic from '@anthropic-ai/sdk';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { createToolRunner, type FinishInput, type ToolUse } from '../tools/index.ts';
import { holdUnconfirmed } from '../tools/link-gate.ts';
import { assistantSeq, replySeq } from './messages.ts';
import { recordPhase } from './phase.ts';
import { principalLive, scopeOf } from './principal.ts';
import { getLoopRun, listMessages, putMessage } from './repo-loop.ts';
import type { AssistantRunParams, End, LoopDeps, ToolsResult } from './types.ts';

type Block = Anthropic.Beta.Messages.BetaContentBlock;

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A blueprint's id is a short slug; anything else (an org template's uuid, free text) is not shown. */
const slugOf = (use: ToolUse): string | null => {
  const id = (use.input as { id?: unknown } | null)?.id;
  return use.name === 'get_blueprint' && typeof id === 'string' && SLUG.test(id) ? id : null;
};

const end = (e: End): ToolsResult => ({ next: 'end', end: e });

/** What `finish` asked for, as an end of the run. A create that finished `created` is applied. */
export function endOfFinish(kind: 'create' | 'modify', finish: FinishInput): End {
  if (finish.outcome === 'cannot') return { outcome: 'done', stopReason: 'finish' };
  if (finish.outcome === 'question') return { outcome: 'question', stopReason: 'finish' };
  if (kind === 'create' && finish.outcome === 'created')
    return { outcome: 'done', stopReason: 'finish', apply: true };
  return { outcome: 'proposal', stopReason: 'finish' };
}

/**
 * The end `finish` asks for, after the link gate: a draft that adds links the member did not write ends
 * the run as a question (they are kept on the draft) and nothing is applied or proposed.
 */
export async function gatedEnd(
  ctx: ServiceContext,
  scope: Parameters<typeof holdUnconfirmed>[1],
  kind: 'create' | 'modify',
  finish: FinishInput,
): Promise<End> {
  if (
    (finish.outcome === 'created' || finish.outcome === 'proposal') &&
    (await holdUnconfirmed(ctx, scope)).length > 0
  )
    return { outcome: 'question', stopReason: 'link_unconfirmed' };
  return endOfFinish(kind, finish);
}

/**
 * Executes one turn's tool uses in order (architecture 2a `tools-n`, retries 2). Results are stored in
 * `ai_run_messages` at the turn's reply slot, not returned, so a retried step finds them and runs
 * nothing twice. `finish` ends the run; uses after it are not run.
 */
export async function runTools(
  ctx: ServiceContext,
  deps: LoopDeps,
  p: AssistantRunParams,
  turn: number,
): Promise<ToolsResult> {
  const db = ctx.env.DB;
  const run = await getLoopRun(db, p.orgId, p.runId);
  if (!run?.open) return { next: 'stop' };
  if (!(await principalLive(ctx, p.orgId, p.runId, run)))
    return end({ outcome: 'failed', stopReason: 'principal' });

  const rows = await listMessages(db, p.orgId, p.runId);
  const assistant = rows.find((m) => m.seq === assistantSeq(turn));
  if (!assistant) throw new Error('The turn has no stored assistant message.');
  const uses: ToolUse[] = (JSON.parse(assistant.content) as Block[]).flatMap((b) =>
    b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : [],
  );

  const scope = scopeOf(ctx, p.orgId, p.runId, run);
  if (!scope) return end({ outcome: 'failed', stopReason: 'principal' });
  const stored = rows.find((m) => m.seq === replySeq(turn));
  if (stored) return afterReply(ctx, scope, run.kind, uses, JSON.parse(stored.content));

  const runner = (deps.createTools ?? createToolRunner)(ctx, scope);
  const results: Array<{
    type: 'tool_result';
    tool_use_id: string;
    content: string;
    is_error: boolean;
  }> = [];
  let finish: FinishInput | undefined;
  for (const use of uses) {
    if (use.name === 'check_draft') await recordPhase(ctx, p.orgId, p.runId, 'checking');
    const result = await runner(use);
    results.push({
      type: 'tool_result',
      tool_use_id: use.id,
      content: result.content,
      is_error: result.isError,
    });
    if (use.name === 'get_blueprint' || use.name === 'get_template')
      await recordPhase(ctx, p.orgId, p.runId, 'choosing', { detail: slugOf(use) });
    if (result.finish && !result.isError) {
      finish = result.finish;
      break;
    }
  }
  // Every tool_use needs a tool_result in the stored reply, finish or not.
  for (const use of uses)
    if (!results.some((r) => r.tool_use_id === use.id))
      results.push({
        type: 'tool_result',
        tool_use_id: use.id,
        content: 'Not run.',
        is_error: true,
      });
  await putMessage(db, {
    id: ctx.ids.id(),
    orgId: p.orgId,
    runId: p.runId,
    threadId: run.threadId,
    now: ctx.clock.now(),
    seq: replySeq(turn),
    role: 'tool',
    content: JSON.stringify(results),
  });
  return finish ? end(await gatedEnd(ctx, scope, run.kind, finish)) : { next: 'turn' };
}

/** A retried step: the stored results say whether `finish` already ended the run. */
async function afterReply(
  ctx: ServiceContext,
  scope: Parameters<typeof holdUnconfirmed>[1],
  kind: 'create' | 'modify',
  uses: ToolUse[],
  results: Array<{ tool_use_id: string; content: string; is_error: boolean }>,
): Promise<ToolsResult> {
  const done = uses.find((u) => u.name === 'finish');
  const result = done && results.find((r) => r.tool_use_id === done.id && !r.is_error);
  return done && result
    ? end(await gatedEnd(ctx, scope, kind, done.input as FinishInput))
    : { next: 'turn' };
}
