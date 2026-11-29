import type Anthropic from '@anthropic-ai/sdk';
import type { MessageRow } from './repo-loop.ts';

type Param = Extract<Anthropic.Beta.Messages.BetaMessageParam, { role: 'user' | 'assistant' }>;
type Block = Anthropic.Beta.Messages.BetaContentBlock;

/**
 * Seq layout of `ai_run_messages`: 0 is the member's message, turn n writes its assistant message at
 * 2n-1 and the reply (tool results, or "Continue.") at 2n. Fixed slots make every write idempotent.
 */
export const assistantSeq = (turn: number): number => 2 * turn - 1;
export const replySeq = (turn: number): number => 2 * turn;

/** The turns after the first message, as the API takes them. */
export function historyOf(rows: MessageRow[]): Param[] {
  return rows
    .filter((m) => m.seq > 0)
    .map((m) => ({
      role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: JSON.parse(m.content) as NonNullable<Param['content']>,
    }));
}

export const descriptionOf = (rows: MessageRow[]): string =>
  rows.find((m) => m.seq === 0)?.content ?? '';

export function textOf(content: Block[]): string {
  return content
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('\n')
    .trim();
}
