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
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain('/scan/tag-jobs/job-1');
  });
});
