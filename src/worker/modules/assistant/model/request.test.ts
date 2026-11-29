import { describe, expect, it } from 'vitest';
import { ASSISTANT_PREFIX } from '../../../../generated/assistant-prefix.ts';
import { buildRequest, FALLBACK_BETA } from './request.ts';

const input = {
  orgContext: 'Org: Test Gym. Time zone: America/Los_Angeles.',
  description: 'A monthly gym pass',
  turns: [
    {
      role: 'assistant' as const,
      content: [
        { type: 'thinking' as const, thinking: '', signature: 'sig' },
        { type: 'tool_use' as const, id: 'tu1', name: 'get_blueprint', input: { id: 'x' } },
      ],
    },
    {
      role: 'user' as const,
      content: [{ type: 'tool_result' as const, tool_use_id: 'tu1', content: 'ok' }],
    },
  ],
  maxTokens: 8000,
};

describe('buildRequest', () => {
  it('matches the 2c layout', () => {
    const req = buildRequest(input);
    const shape = {
      ...req,
      tools: (req.tools ?? []).map((t) =>
        'name' in t ? `${t.name} strict=${'strict' in t && t.strict}` : '?',
      ),
      system: (req.system as { type: string; cache_control?: unknown; text: string }[]).map(
        (b) => ({
          ...b,
          text: `${b.text.slice(0, 40)}... (${b.text === ASSISTANT_PREFIX.system ? 'frozen prefix' : 'other'})`,
        }),
      ),
    };
    expect(shape).toMatchInlineSnapshot(`
      {
        "betas": [
          "server-side-fallback-2026-07-01",
        ],
        "fallbacks": "default",
        "max_tokens": 8000,
        "messages": [
          {
            "content": [
              {
                "text": "Org: Test Gym. Time zone: America/Los_Angeles.",
                "type": "text",
              },
              {
                "text": "A monthly gym pass",
                "type": "text",
              },
            ],
            "role": "user",
          },
          {
            "content": [
              {
                "signature": "sig",
                "thinking": "",
                "type": "thinking",
              },
              {
                "id": "tu1",
                "input": {
                  "id": "x",
                },
                "name": "get_blueprint",
                "type": "tool_use",
              },
            ],
            "role": "assistant",
          },
          {
            "content": [
              {
                "cache_control": {
                  "type": "ephemeral",
                },
                "content": "ok",
                "tool_use_id": "tu1",
                "type": "tool_result",
              },
            ],
            "role": "user",
          },
        ],
        "model": "claude-sonnet-5-5",
        "output_config": {
          "effort": "medium",
        },
        "system": [
          {
            "cache_control": {
              "type": "ephemeral",
            },
            "text": "You make and change wallet pass template... (frozen prefix)",
            "type": "text",
          },
        ],
        "thinking": {
          "type": "adaptive",
        },
        "tool_choice": {
          "type": "auto",
        },
        "tools": [
          "get_blueprint strict=true",
          "get_template strict=true",
          "check_draft strict=true",
          "set_test_input strict=true",
          "finish strict=true",
        ],
      }
    `);
  });

  it('puts breakpoint 1 on the frozen system block and breakpoint 2 on the last block only', () => {
    const req = buildRequest(input);
    const system = req.system as { cache_control?: unknown }[];
    expect(system).toHaveLength(1);
    expect(system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    const marked = JSON.stringify(req.messages).match(/cache_control/g) ?? [];
    expect(marked).toHaveLength(1);
    const last = req.messages[req.messages.length - 1];
    const blocks = last?.content as { cache_control?: unknown }[];
    expect(blocks[blocks.length - 1]?.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('keeps volatile context in the first user message, after the prefix', () => {
    const req = buildRequest(input);
    expect(JSON.stringify([req.tools, req.system])).not.toContain('Test Gym');
    expect(JSON.stringify(req.messages[0])).toContain('Test Gym');
    expect(req.betas).toEqual([FALLBACK_BETA]);
  });

  it('does not mutate the caller history, and marks a lone first message', () => {
    const turns = structuredClone(input.turns);
    buildRequest({ ...input, turns });
    expect(JSON.stringify(turns)).not.toContain('cache_control');
    const first = buildRequest({ ...input, turns: [] });
    expect(JSON.stringify(first.messages)).toContain('"cache_control"');
  });

  it('never puts a breakpoint on a thinking block', () => {
    const req = buildRequest({
      ...input,
      turns: [{ role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }] }],
    });
    expect(JSON.stringify(req.messages)).not.toContain('cache_control');
  });
});
