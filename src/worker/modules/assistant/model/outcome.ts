import type Anthropic from '@anthropic-ai/sdk';

type Response = Anthropic.Beta.Messages.BetaMessage;

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** What the loop does with one response. */
export type Outcome =
  | { kind: 'tools'; calls: ToolCall[] }
  | { kind: 'refusal'; category: string | null }
  | { kind: 'continue' }
  | { kind: 'truncated' }
  | { kind: 'question'; text: string }
  | { kind: 'stopped'; reason: string };

const textOf = (message: Response) =>
  message.content
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('\n')
    .trim();

/**
 * `refusal` ends the run. `max_tokens` asks for one continuation, then stops. Text with no tool
 * call (`end_turn`) is the model asking the member something. Any other stop, or an empty `end_turn`,
 * ends the run: it is not a question to show. Tool calls cut off by `max_tokens`
 * are never run.
 */
export function classify(message: Response, opts: { continued: boolean }): Outcome {
  if (message.stop_reason === 'refusal') {
    return { kind: 'refusal', category: message.stop_details?.category ?? null };
  }
  if (message.stop_reason === 'max_tokens') {
    return opts.continued ? { kind: 'truncated' } : { kind: 'continue' };
  }
  const calls = message.content.flatMap((b) =>
    b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : [],
  );
  if (calls.length > 0) return { kind: 'tools', calls };
  const text = textOf(message);
  if (message.stop_reason === 'end_turn' && text) return { kind: 'question', text };
  return { kind: 'stopped', reason: message.stop_reason ?? 'none' };
}
