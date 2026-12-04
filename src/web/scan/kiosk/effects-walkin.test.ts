import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { type EffectEnv, runEffect } from './effects.ts';
import type { KioskEffect } from './types.ts';

const effect = {
  t: 'walkIn',
  epoch: 1,
  body: {
    details: { firstName: 'Zed', lastName: 'Ng', email: 'zed@example.com' },
    acceptances: [],
    idempotencyKey: 'key-00000001',
  },
} as unknown as KioskEffect;

const busy = () =>
  new ScanApiError({ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS', detail: 'running' });

function env(walkIn: ReturnType<typeof vi.fn>) {
  const events: { type: string; [k: string]: unknown }[] = [];
  const waits: number[] = [];
  const e = {
    api: { walkIn },
    dispatch: (ev: { type: string }) => events.push(ev),
    signal: () => new AbortController().signal,
    wait: async (ms: number) => {
      waits.push(ms);
    },
  } as unknown as EffectEnv;
  return { e, events, waits };
}

describe('walk-in send', () => {
  it('waits and retries the same key while the first request runs', async () => {
    const walkIn = vi
      .fn()
      .mockRejectedValueOnce(busy())
      .mockRejectedValueOnce(busy())
      .mockResolvedValue({ screen: 'welcome' });
    const { e, events, waits } = env(walkIn);
    await runEffect(effect, e);
    expect(walkIn).toHaveBeenCalledTimes(3);
    expect(walkIn.mock.calls[0]?.[0].idempotencyKey).toBe('key-00000001');
    expect(walkIn.mock.calls[2]?.[0].idempotencyKey).toBe('key-00000001');
    expect(waits).toEqual([1000, 2000]);
    expect(events.at(-1)?.type).toBe('view');
  });

  it('gives up after three retries and fails to the desk', async () => {
    const walkIn = vi.fn().mockRejectedValue(busy());
    const { e, events } = env(walkIn);
    await runEffect(effect, e);
    expect(walkIn).toHaveBeenCalledTimes(4);
    expect(events.at(-1)).toMatchObject({ type: 'fail', source: 'walkin', kind: 'server' });
  });

  it('does not retry another error', async () => {
    const walkIn = vi
      .fn()
      .mockRejectedValue(new ScanApiError({ status: 500, code: 'x', detail: 'x' }));
    const { e, waits } = env(walkIn);
    await runEffect(effect, e);
    expect(walkIn).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });
});
