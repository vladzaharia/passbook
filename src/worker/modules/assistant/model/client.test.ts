import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModelClient, isApiError, RETRY_DELAYS_MS } from './client.ts';
import { buildRequest } from './request.ts';

const params = buildRequest({
  orgContext: 'ctx',
  description: 'a pass',
  turns: [],
  maxTokens: 1500,
});
const ok = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content: [{ type: 'text', text: 'hi' }],
  stop_reason: 'end_turn',
  stop_details: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const failure = (status: number, type: string) =>
  reply(status, { type: 'error', error: { type, message: type } });

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;
const sleep = vi.fn(async (_ms: number) => {});
const client = () => createModelClient({ ANTHROPIC_API_KEY: 'test-key-not-real' }, { sleep });

beforeEach(() => {
  sleep.mockClear();
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as never;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('model client', () => {
  it('reports every attempt, the failed ones with their status', async () => {
    fetchMock
      .mockResolvedValueOnce(failure(529, 'overloaded_error'))
      .mockResolvedValueOnce(reply(200, ok));
    const seen: unknown[] = [];
    const c = createModelClient(
      { ANTHROPIC_API_KEY: 'test-key-not-real' },
      {
        sleep,
        onAttempt: (a) => {
          seen.push({ n: a.n, status: a.status, got: a.message !== null });
        },
      },
    );
    await c.create(params);
    expect(seen).toEqual([
      { n: 1, status: 529, got: false },
      { n: 2, status: 200, got: true },
    ]);
  });

  it('posts the request to the beta messages endpoint without fallbacks', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, ok));
    const message = await client().create(params);
    expect(message.model).toBe('claude-sonnet-5-5');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/v1/messages');
    const headers = new Headers(init.headers);
    expect(headers.get('anthropic-beta') ?? '').not.toContain('fallback');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: 'claude-sonnet-5-5',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      tool_choice: { type: 'auto' },
      max_tokens: 1500,
    });
    expect(body).not.toHaveProperty('fallbacks');
    expect(body.tools.every((t: { strict?: boolean }) => t.strict === true)).toBe(true);
  });

  it('retries 429 then 529 at 2 s and 8 s, then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(failure(429, 'rate_limit_error'))
      .mockResolvedValueOnce(failure(529, 'overloaded_error'))
      .mockResolvedValueOnce(reply(200, ok));
    await client().create(params);
    expect(RETRY_DELAYS_MS).toEqual([2000, 8000]);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 8000]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up after two retries and throws the last error', async () => {
    fetchMock.mockImplementation(async () => failure(429, 'rate_limit_error'));
    await expect(client().create(params)).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    fetchMock.mockImplementation(async () => failure(400, 'invalid_request_error'));
    await expect(client().create(params)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('refuses to build without a key', () => {
    expect(() => createModelClient({})).toThrowError(
      expect.objectContaining({ code: 'AI_UNAVAILABLE' }),
    );
  });

  it('classifies a non-retryable API error synchronously, for the loop catch', async () => {
    fetchMock.mockResolvedValueOnce(failure(400, 'invalid_request_error'));
    const error = await client()
      .create(params)
      .catch((e: unknown) => e);
    expect(isApiError(error)).toBe(true);
    expect(isApiError(new Error('x'))).toBe(false);
  });
});
