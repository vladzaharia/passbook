import type Anthropic from '@anthropic-ai/sdk';
import { ASSISTANT_PREFIX } from '../../../../generated/assistant-prefix.ts';
import { MODEL } from './pricing.ts';

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Extract<Anthropic.Beta.Messages.BetaMessageParam, { role: 'user' | 'assistant' }>;
type Block = Anthropic.Beta.Messages.BetaContentBlockParam;

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface RunRequestInput {
  /** Volatile org context (name, brand, time zone, today's date, limits). Never part of the prefix. */
  orgContext: string;
  /** The member's description or follow-up. */
  description: string;
  /** Everything after the first user message: assistant turns and tool results, in order. */
  turns: Message[];
  maxTokens: number;
}

/** Breakpoint 2: the last block of the last message, copied so the caller's history is untouched. */
function withBreakpoint(messages: Message[]): Message[] {
  const last = messages[messages.length - 1];
  if (!last) return messages;
  const blocks: Block[] =
    typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content];
  const tail = blocks[blocks.length - 1];
  if (!tail || tail.type === 'thinking' || tail.type === 'redacted_thinking') return messages;
  blocks[blocks.length - 1] = { ...tail, cache_control: { type: 'ephemeral' } } as Block;
  return [...messages.slice(0, -1), { ...last, content: blocks }];
}

/**
 * Cache layout (architecture 2c): tools, then the frozen system text with breakpoint 1, then the
 * first user message carrying the volatile context, then the turns with breakpoint 2 on the last block.
 */
export function buildRequest(input: RunRequestInput): Params {
  const first: Message = {
    role: 'user',
    content: [
      { type: 'text', text: input.orgContext },
      { type: 'text', text: input.description },
    ],
  };
  return {
    model: MODEL,
    max_tokens: input.maxTokens,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    tools: ASSISTANT_PREFIX.tools,
    tool_choice: { type: 'auto' },
    system: [{ type: 'text', text: ASSISTANT_PREFIX.system, cache_control: { type: 'ephemeral' } }],
    messages: withBreakpoint([first, ...input.turns]),
  };
}
