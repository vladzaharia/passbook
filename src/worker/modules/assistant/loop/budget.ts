import { ASSISTANT_PREFIX } from '../../../../generated/assistant-prefix.ts';
import { MAX_TOKENS, maxTokensFor, worstCase } from '../model/pricing.ts';
import { MICROS_PER_CREDIT } from '../refund.ts';
import type { RunKind } from '../repo-runs.ts';
import type { MessageRow, TurnRow } from './repo-loop.ts';

/** Turn caps (architecture 1a): model calls a run may make, continuations included. */
export const TURN_CAP: Record<RunKind, number> = { create: 12, modify: 5 };

const CHARS_PER_TOKEN = 3;
const PREFIX_CHARS = ASSISTANT_PREFIX.system.length + JSON.stringify(ASSISTANT_PREFIX.tools).length;
const tokensOf = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

/**
 * `est_input` for the next call (architecture 1a): the last call's whole input plus its output plus the
 * new tool result at 3 chars a token; before the first call, the prefix and the first message.
 */
export function estimateInput(
  turns: TurnRow[],
  messages: MessageRow[],
  firstChars: number,
): number {
  const last = turns.filter((t) => t.state === 'ok').at(-1);
  if (!last) return tokensOf(PREFIX_CHARS + firstChars);
  const fresh = messages.filter((m) => m.role === 'tool').at(-1);
  return (
    last.inputTokens +
    last.cacheReadTokens +
    last.cacheWriteTokens +
    last.outputTokens +
    tokensOf(fresh?.content.length ?? 0)
  );
}

export const spentMicros = (turns: TurnRow[]): number =>
  turns.reduce((sum, t) => sum + (t.state === 'calling' ? 0 : t.costMicros), 0);

/** `max_tokens` for the next call, or null when the reservation cannot cover the smallest call. */
export function callBudget(
  reservedCredits: number,
  turns: TurnRow[],
  estInput: number,
): { maxTokens: number | null; remainingMicros: number } {
  const remainingMicros = reservedCredits * MICROS_PER_CREDIT - spentMicros(turns);
  return { maxTokens: maxTokensFor(remainingMicros, estInput), remainingMicros };
}

/** What a call whose usage is unknown may have cost: it is booked to the platform, never the org. */
export const worstCaseOf = (estInput: number, maxTokens: number | null): number =>
  worstCase(estInput, maxTokens ?? MAX_TOKENS);
