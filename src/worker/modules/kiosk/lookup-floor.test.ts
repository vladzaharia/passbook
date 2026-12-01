import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { RESPONSE_FLOOR_MS, withFloor } from './lookup-floor.ts';

function fakeCtx() {
  const state = { t: 1_000, slept: [] as number[] };
  const ctx = {
    clock: {
      now: () => state.t,
      sleep: async (ms: number) => {
        state.slept.push(ms);
        state.t += ms;
      },
    },
  } as unknown as ServiceContext;
  return { ctx, state };
}

describe('response floor', () => {
  it('waits out the rest of 400 ms on the context clock', async () => {
    const { ctx, state } = fakeCtx();
    await withFloor(ctx, async () => {
      state.t += 100;
    });
    expect(state.slept).toEqual([RESPONSE_FLOOR_MS - 100]);
  });

  it('adds nothing to work that took longer', async () => {
    const { ctx, state } = fakeCtx();
    await withFloor(ctx, async () => {
      state.t += RESPONSE_FLOOR_MS + 50;
    });
    expect(state.slept).toEqual([]);
  });
});
