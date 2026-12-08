import { describe, expect, it, vi } from 'vitest';
import { createLazyScanApi } from './lazy-api.ts';

const answer = () =>
  new Response(null, { status: 204, headers: { 'content-type': 'application/json' } });

describe('createLazyScanApi', () => {
  it('calls a method on a namespace, not only on the client', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => answer());
    const api = createLazyScanApi({ fetch: fetchFn as unknown as typeof fetch, csrf: () => 'c' });
    expect(typeof api.tagJobs.putTagDeviceCaps).toBe('function');
    await api.tagJobs.cancelTagJob('job-1');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe('/api/v1/scan/tag-jobs/job-1/cancel');
  });

  it('keeps one proxy per path, so a namespace is stable across renders', () => {
    const api = createLazyScanApi({ fetch: vi.fn() as unknown as typeof fetch, csrf: () => 'c' });
    expect(api.tagJobs).toBe(api.tagJobs);
    expect(api.tagJobs.cancelTagJob).toBe(api.tagJobs.cancelTagJob);
  });

  it('is never a thenable, so awaiting the client or a namespace resolves', async () => {
    const api = createLazyScanApi({ fetch: vi.fn() as unknown as typeof fetch, csrf: () => 'c' });
    expect((api as unknown as { then?: unknown }).then).toBeUndefined();
    expect((api.tagJobs as unknown as { then?: unknown }).then).toBeUndefined();
    expect((api as unknown as Record<symbol, unknown>)[Symbol.toPrimitive]).toBeUndefined();
    await expect(Promise.resolve(api.tagJobs)).resolves.toBe(api.tagJobs);
  });
});
