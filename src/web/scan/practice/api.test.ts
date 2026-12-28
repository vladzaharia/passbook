import { describe, expect, it, vi } from 'vitest';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { practiceCalls } from './api.ts';

describe('practiceCalls', () => {
  it('reads this person’s progress, filtered by round when given', async () => {
    const items = [
      {
        staffId: 'dee',
        round: 'desk',
        state: 'not_started',
        run: null,
        currentStep: null,
        chapter: null,
        stepsDone: [],
        kitEdition: null,
        practisedAt: null,
        updatedAt: 1,
      },
    ];
    const request = vi.fn(async (...args: unknown[]) => {
      const schema = args[2] as { parse: (value: unknown) => unknown };
      return schema.parse({ items });
    });
    const api = practiceCalls(request as unknown as ScanRequest);
    expect(await api.getProgress()).toEqual(items);
    expect(await api.getProgress('desk')).toEqual(items);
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
