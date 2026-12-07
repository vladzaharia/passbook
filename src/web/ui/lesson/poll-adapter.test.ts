import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityAdapter } from './adapter.ts';
import { polled } from './poll-adapter.ts';

describe('polled', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fetches again after the interval while a check keeps reading, once per interval', async () => {
    const refresh = vi.fn(async () => []);
    const base: EntityAdapter = { roots: [['x']], read: () => [], refresh };
    const qc = new QueryClient();
    const adapter = polled(base, 1000);
    adapter.read(qc, { orgId: 'o' });
    adapter.read(qc, { orgId: 'o' });
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
    adapter.read(qc, { orgId: 'o' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('logs a failed fetch and polls again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const refresh = vi.fn(async () => {
      throw new Error('offline');
    });
    const adapter = polled({ roots: [['x']], read: () => [], refresh }, 1000);
    const qc = new QueryClient();
    adapter.read(qc, { orgId: 'o' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(warn).toHaveBeenCalledWith('lessons.poll_failed', expect.any(Error));
    adapter.read(qc, { orgId: 'o' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
