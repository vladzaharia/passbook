import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
import { scanApiPath } from './api.ts';

describe('tagJobCalls urls', () => {
  it('every call hits the scan API base once', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      urls.push(url);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { tagJobs } = createScanApi({
      fetch: fetchFn as unknown as typeof fetch,
      csrf: () => 'c',
      sleep: async () => {},
    });
    const calls = [
      () => tagJobs.currentTagJob(),
      () => tagJobs.shownTagJob('j'),
      () => tagJobs.startTagJobItem('j', {} as never),
      () => tagJobs.completeTagWrite('w', {} as never),
      () => tagJobs.abortTagWrite('w', {} as never),
      () => tagJobs.abortTagProgram('p', { responses: [], why: 'lost' }),
      () => tagJobs.abortItem({ kind: 'write', id: 'w' }, 'failed'),
      () => tagJobs.abortItem({ kind: 'program', id: 'p' }, 'failed'),
      () => tagJobs.startTagJobKeying('j', {} as never),
      () => tagJobs.startTagProgram({} as never),
      () => tagJobs.tagProgramAuth('p', []),
      () => tagJobs.tagProgramProbe('p', []),
      () => tagJobs.tagProgramReauth('p', []),
      () => tagJobs.tagProgramResult('p', {} as never),
      () => tagJobs.cancelTagJob('j'),
      () => tagJobs.putTagDeviceCaps({} as never),
    ];
    for (const call of calls) await call().catch(() => undefined);
    expect(urls.length).toBeGreaterThanOrEqual(calls.length);
    for (const url of urls) {
      expect(url.startsWith('/api/v1/scan/')).toBe(true);
      expect(url).not.toContain('/scan/scan/');
    }
  });

  it('scanApiPath strips one leading /scan and refuses anything else', () => {
    expect(scanApiPath('/scan/tag-devices/me')).toBe('/tag-devices/me');
    expect(() => scanApiPath('/tag-devices/me')).toThrow();
  });
});
