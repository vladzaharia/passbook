import { describe, expect, it, vi } from 'vitest';

let attempts = 0;
vi.mock('@anthropic-ai/sdk', async (original) => {
  attempts++;
  if (attempts === 1) throw new Error('chunk failed to load');
  return original();
});

describe('model client SDK load', () => {
  it('reports the attempt, answers AI_UNAVAILABLE, and imports again on the next call', async () => {
    const { createModelClient } = await import('./client.ts');
    const { buildRequest } = await import('./request.ts');
    const params = buildRequest({ orgContext: 'c', description: 'd', turns: [], maxTokens: 10 });
    const seen: unknown[] = [];
    const client = createModelClient(
      { ANTHROPIC_API_KEY: 'test-key-not-real' },
      { onAttempt: (a) => void seen.push({ n: a.n, status: a.status }) },
    );
    await expect(client.create(params)).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(seen).toEqual([{ n: 1, status: null }]);
    const real = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('{"type":"error","error":{"type":"invalid_request_error","message":"x"}}', {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as never;
    try {
      await expect(client.create(params)).rejects.toMatchObject({ status: 400 });
    } finally {
      globalThis.fetch = real;
    }
  });
});
