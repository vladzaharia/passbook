import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from './scan-api.ts';

function setup(body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
  });
  return { api, calls };
}

describe('identify calls', () => {
  it('posts the read to /scan/identify', async () => {
    const { api, calls } = setup({
      id: '01900000-0000-7000-8000-000000000001',
      at: 1,
      outcome: 'not_found',
    });
    const out = await api.identify({
      input: { code: 'ABCD2345', method: 'manual' },
      via: 'lookup',
    } as never);
    expect(out.outcome).toBe('not_found');
    expect(calls[0]?.url).toContain('/scan/identify');
    expect(calls[0]?.init.method).toBe('POST');
  });

  it('posts queued notes to /scan/notes/sync', async () => {
    const { api, calls } = setup({ items: [] });
    await api.syncNotes({ items: [] } as never);
    expect(calls[0]?.url).toContain('/scan/notes/sync');
  });
});
