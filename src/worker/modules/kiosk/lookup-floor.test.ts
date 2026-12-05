import { describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { RESPONSE_FLOOR_MS, withFloor } from './lookup-floor.ts';

const ctxAt = (times: number[]) =>
  ({ clock: { now: () => times.shift() ?? 0, sleep: vi.fn() } }) as unknown as ServiceContext;

describe('withFloor', () => {
  it('reports work that outlasts the floor, and sleeps for work that does not', async () => {
    const over = vi.fn();
    await withFloor(ctxAt([0, RESPONSE_FLOOR_MS + 50]), async () => 1, over);
    expect(over).toHaveBeenCalledTimes(1);
    const fast = ctxAt([0, 100]);
    await withFloor(fast, async () => 1, over);
    expect(over).toHaveBeenCalledTimes(1);
    expect(fast.clock.sleep).toHaveBeenCalledWith(RESPONSE_FLOOR_MS - 100);
  });
});
