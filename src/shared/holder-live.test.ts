import { describe, expect, it } from 'vitest';
import {
  createHolderLive,
  type HolderCodeResult,
  type HolderLiveClock,
  type HolderLiveState,
} from './holder-live.ts';

function rig(results: HolderCodeResult[]) {
  let t = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: HolderLiveClock = {
    now: () => t,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const calls: number[] = [];
  const states: HolderLiveState[] = [];
  let visible = true;
  let notify = () => {};
  const live = createHolderLive({
    fetchCode: async () => {
      calls.push(t);
      return results[Math.min(calls.length - 1, results.length - 1)] as HolderCodeResult;
    },
    clock,
    onState: (s) => states.push(s),
    visibility: {
      visible: () => visible,
      subscribe: (cb) => {
        notify = cb;
        return () => {};
      },
    },
  });
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  async function advance(ms: number) {
    const end = t + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
      await flush();
    }
    t = end;
  }
  return {
    live,
    calls,
    states,
    advance,
    flush,
    setVisible(v: boolean) {
      visible = v;
      notify();
    },
  };
}

const code = (svg: string, refreshInMs = 60_000, validForMs = 165_000): HolderCodeResult => ({
  kind: 'code',
  svg,
  refreshInMs,
  validForMs,
});

describe('holder live timing', () => {
  it('shows a code, refetches on schedule and goes stale when the window ends', async () => {
    const r = rig([code('a', 60_000, 100_000), { kind: 'error' }]);
    r.live.start();
    await r.flush();
    expect(r.states.at(-1)).toMatchObject({ kind: 'live', svg: 'a', validUntil: 100_000 });
    await r.advance(60_000);
    expect(r.calls).toEqual([0, 60_000]);
    await r.advance(40_000);
    expect(r.states.at(-1)).toEqual({ kind: 'stale' });
  });

  it('honours Retry-After and keeps the code until it expires', async () => {
    const r = rig([
      code('a', 10_000, 100_000),
      { kind: 'limited', retryAfterMs: 30_000 },
      code('b'),
    ]);
    r.live.start();
    await r.flush();
    await r.advance(10_000);
    expect(r.calls).toEqual([0, 10_000]);
    await r.advance(29_000);
    expect(r.calls).toEqual([0, 10_000]);
    expect(r.states.at(-1)).toMatchObject({ kind: 'live', svg: 'a' });
    await r.advance(1000);
    expect(r.calls).toEqual([0, 10_000, 40_000]);
    expect(r.states.at(-1)).toMatchObject({ kind: 'live', svg: 'b' });
  });

  it('backs off after errors, doubling to the cap', async () => {
    const r = rig([{ kind: 'error' }]);
    r.live.start();
    await r.flush();
    await r.advance(5000 + 10_000 + 20_000 + 40_000 + 60_000);
    expect(r.calls).toEqual([0, 5000, 15_000, 35_000, 75_000, 135_000]);
  });

  it('stops on a gone answer', async () => {
    const r = rig([{ kind: 'gone' }]);
    r.live.start();
    await r.flush();
    expect(r.states.at(-1)).toEqual({ kind: 'gone' });
    await r.advance(600_000);
    expect(r.calls).toEqual([0]);
  });

  it('pauses while hidden and refetches on return, stale if the window passed', async () => {
    const r = rig([code('a', 10_000, 50_000), code('b')]);
    r.live.start();
    await r.flush();
    r.setVisible(false);
    await r.advance(120_000);
    expect(r.calls).toEqual([0]);
    r.setVisible(true);
    expect(r.states.at(-1)).toEqual({ kind: 'stale' });
    await r.flush();
    expect(r.calls).toEqual([0, 120_000]);
    expect(r.states.at(-1)).toMatchObject({ kind: 'live', svg: 'b' });
  });

  it('does nothing after stop', async () => {
    const r = rig([code('a', 10_000)]);
    r.live.start();
    await r.flush();
    r.live.stop();
    await r.advance(100_000);
    expect(r.calls).toEqual([0]);
  });
});
