import { describe, expect, it, vi } from 'vitest';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { practiceCalls } from './api.ts';

describe('practiceCalls', () => {
  it('reads this person’s progress, filtered by round when given', async () => {
    const request = vi.fn(async (..._args: unknown[]) => []);
    const api = practiceCalls(request as unknown as ScanRequest);
    await api.getProgress();
    await api.getProgress('desk');
    expect(request.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['GET', '/practice/progress'],
      ['GET', '/practice/progress?round=desk'],
    ]);
  });

  it('posts one update with no answer body', async () => {
    const request = vi.fn(async (..._args: unknown[]) => undefined);
    const api = practiceCalls(request as unknown as ScanRequest);
    const update = { kind: 'step_done', round: 'scanner', step: 'scanner.start' } as const;
    await api.sendUpdate(update);
    expect(request).toHaveBeenCalledWith('POST', '/practice/progress', null, update, undefined);
  });

  it('reads the codes as a sensitive call, so the fetch is no-store', async () => {
    const request = vi.fn(async (..._args: unknown[]) => ({ personas: [] }));
    await practiceCalls(request as unknown as ScanRequest).getKitCodes();
    expect(request.mock.calls[0]?.[0]).toBe('GET');
    expect(request.mock.calls[0]?.[1]).toBe('/practice-kit/codes');
    expect(request.mock.calls[0]?.[4]).toMatchObject({ sensitive: true });
  });
});
