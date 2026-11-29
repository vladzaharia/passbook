import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { classify } from './outcome.ts';

const message = (over: Record<string, unknown>) =>
  ({ content: [], stop_reason: 'end_turn', stop_details: null, ...over }) as never as Parameters<
    typeof classify
  >[0] &
    Anthropic.Beta.Messages.BetaMessage;

describe('classify', () => {
  it('ends on a refusal and keeps the category', () => {
    expect(
      classify(
        message({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }),
        { continued: false },
      ),
    ).toEqual({ kind: 'refusal', category: 'cyber' });
    expect(classify(message({ stop_reason: 'refusal' }), { continued: true })).toEqual({
      kind: 'refusal',
      category: null,
    });
  });

  it('continues once on max_tokens, then stops', () => {
    expect(classify(message({ stop_reason: 'max_tokens' }), { continued: false })).toEqual({
      kind: 'continue',
    });
    expect(classify(message({ stop_reason: 'max_tokens' }), { continued: true })).toEqual({
      kind: 'truncated',
    });
  });

  it('ignores tool calls from a model that declined before a fallback block', () => {
    const served = message({
      content: [
        { type: 'tool_use', id: 't0', name: 'check_draft', input: {} },
        { type: 'fallback', model: 'claude-sonnet-5-5' },
        { type: 'tool_use', id: 't1', name: 'finish', input: {} },
      ],
    });
    expect(classify(served, { continued: false })).toEqual({
      kind: 'tools',
      calls: [{ id: 't1', name: 'finish', input: {} }],
    });
    const declined = message({
      content: [
        { type: 'tool_use', id: 't0', name: 'check_draft', input: {} },
        { type: 'fallback', model: 'claude-sonnet-5-5' },
        { type: 'text', text: 'Which pass?' },
      ],
    });
    expect(classify(declined, { continued: false })).toEqual({
      kind: 'question',
      text: 'Which pass?',
    });
  });

  it('never runs tool calls cut off by max_tokens', () => {
    const cut = message({
      stop_reason: 'max_tokens',
      content: [{ type: 'tool_use', id: 't1', name: 'check_draft', input: {} }],
    });
    expect(classify(cut, { continued: false }).kind).toBe('continue');
  });

  it('returns tool calls in order', () => {
    const out = classify(
      message({
        stop_reason: 'tool_use',
        content: [
          { type: 'thinking', thinking: '', signature: 's' },
          { type: 'tool_use', id: 't1', name: 'get_blueprint', input: { id: 'starter-coupon' } },
          { type: 'tool_use', id: 't2', name: 'check_draft', input: { ops: [] } },
        ],
      }),
      { continued: false },
    );
    expect(out).toEqual({
      kind: 'tools',
      calls: [
        { id: 't1', name: 'get_blueprint', input: { id: 'starter-coupon' } },
        { id: 't2', name: 'check_draft', input: { ops: [] } },
      ],
    });
  });

  it('treats end_turn text as a question', () => {
    const out = classify(
      message({
        content: [
          { type: 'text', text: 'Is this a gym or a cafe? ' },
          { type: 'text', text: 'Pick one.' },
        ],
      }),
      { continued: false },
    );
    expect(out).toEqual({ kind: 'question', text: 'Is this a gym or a cafe? \nPick one.' });
  });
});
