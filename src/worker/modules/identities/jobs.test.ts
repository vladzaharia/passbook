import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { dailyProvisionerBeat } from './jobs.ts';

const NOW = 1_800_000_000_000;

function ctxWith(apple: unknown) {
  const error = vi.fn();
  const ctx = {
    env: { APPLE: apple } as unknown as AppEnv,
    clock: { now: () => NOW },
    log: { error },
  } as unknown as ServiceContext;
  return { ctx, error };
}

describe('dailyProvisionerBeat', () => {
  it('calls calls() once with since = now', async () => {
    const calls = vi.fn(async () => []);
    const { ctx, error } = ctxWith({ calls });
    await dailyProvisionerBeat(ctx);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(calls).toHaveBeenCalledWith(NOW);
    expect(error).not.toHaveBeenCalled();
  });

  it('is a no-op without the binding', async () => {
    const { ctx, error } = ctxWith(undefined);
    await expect(dailyProvisionerBeat(ctx)).resolves.toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('logs the code and resolves when the RPC rejects', async () => {
    const { ctx, error } = ctxWith({
      calls: async () => {
        throw new Error('down');
      },
    });
    await expect(dailyProvisionerBeat(ctx)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('identities.provisioner_beat_failed', {
      code: 'PROVISIONER_BEAT_FAILED',
      error: expect.any(Error),
    });
  });
});
