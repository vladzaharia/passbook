import { describe, expect, it, vi } from 'vitest';
import type { ScanTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import {
  createTagJobRunner,
  type Perform,
  type PerformResult,
  POLL_MS,
  WAIT_IDLE_MS,
} from './runner.ts';

const job = (over: Partial<ScanTagJob> = {}): ScanTagJob => ({
  id: 'j1',
  kind: 'write',
  state: 'pending',
  passTitle: 'Gym',
  tagHint: null,
  holderInitials: 'AB',
  binding: null,
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  requestedByName: 'Sam',
  expiresAt: 9e12,
  takeOver: false,
  ...over,
});

function setup(perform?: Perform, first: ScanTagJob | null = job()) {
  let cur: ScanTagJob | null = first;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const api = {
    currentTagJob: vi.fn(async () => ({ job: cur })),
    shownTagJob: vi.fn(async () => undefined),
    abortTagWrite: vi.fn(async () => undefined),
    cancelTagJob: vi.fn(async () => undefined),
  };
  const r = createTagJobRunner({
    api: api as never,
    ...(perform ? { perform } : {}),
    toFail: () => ({ error: 'network' }),
    setTimer: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { live: boolean }).live = false;
    },
    id: () => 'id',
  });
  const fire = (ms: number) => {
    for (const t of timers.filter((x) => x.live && x.ms === ms)) {
      t.live = false;
      t.fn();
    }
  };
  return {
    r,
    api,
    fire,
    set: (j: ScanTagJob | null) => {
      cur = j;
    },
  };
}
const flush = () => new Promise((res) => setTimeout(res, 0));
const pending = (): { p: Perform; finish(r: PerformResult): void } => {
  let finish: (r: PerformResult) => void = () => undefined;
  return {
    p: () =>
      new Promise<PerformResult>((res) => {
        finish = res;
      }),
    finish: (r) => finish(r),
  };
};

describe('tag job runner', () => {
  it('a nudge reads current and waits for a tag, posting shown', async () => {
    const s = setup(pending().p);
    s.r.nudge({ kind: 'tagJob', id: 'j1', takeOver: false });
    expect(s.r.getState().phase).toBe('fetching');
    await flush();
    expect(s.r.getState().phase).toBe('waitingTag');
    expect(s.api.shownTagJob).toHaveBeenCalledWith('j1');
  });

  it('holding follows onHolding', async () => {
    const s = setup((_j, ctx) => {
      ctx.onHolding();
      return new Promise(() => undefined);
    });
    s.r.restore();
    await flush();
    expect(s.r.getState().phase).toBe('holding');
  });

  it('no job read leaves it idle', async () => {
    const s = setup(undefined, null);
    s.r.restore();
    await flush();
    expect(s.r.getState().phase).toBe('idle');
  });

  it('the default seam reports not available', async () => {
    const s = setup();
    s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({
      phase: 'failed',
      code: 'TAG_UNSUPPORTED',
      canRetry: false,
    });
  });

  it('tagLost aborts the write as moved and allows a retry', async () => {
    const s = setup(async () => ({ type: 'tagLost', tag: 'T', writeId: 'w1' }));
    s.r.restore();
    await flush();
    expect(s.api.abortTagWrite).toHaveBeenCalledWith('w1', { reason: 'moved' });
    expect(s.r.getState()).toMatchObject({ phase: 'failed', reason: 'moved', canRetry: true });
  });

  it('the third start on one tag ends retries', async () => {
    const s = setup(async () => ({
      type: 'failed',
      code: 'TAG_READ_ONLY',
      tag: 'T',
      writeId: 'w',
    }));
    s.r.restore();
    await flush();
    s.r.tryAgain();
    await flush();
    expect(s.r.getState().canRetry).toBe(true);
    s.r.tryAgain();
    await flush();
    expect(s.r.getState()).toMatchObject({
      phase: 'failed',
      code: 'TAG_READ_ONLY',
      canRetry: false,
    });
    expect(s.api.abortTagWrite).toHaveBeenLastCalledWith('w', {
      reason: 'failed',
      code: 'TAG_READ_ONLY',
    });
  });

  it('waits for idle, flags the 60 s wait, and never takes itself over', async () => {
    const s = setup(pending().p);
    s.r.setBusy(true);
    s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({ phase: 'ringing', waitedLong: false });
    s.fire(WAIT_IDLE_MS);
    expect(s.r.getState()).toMatchObject({ phase: 'ringing', waitedLong: true });
    expect(s.api.shownTagJob).not.toHaveBeenCalled();
    s.r.setBusy(false);
    expect(s.r.getState().phase).toBe('waitingTag');
  });

  it('takes over a busy scan on the Console nudge only', async () => {
    const s = setup(pending().p);
    s.r.setBusy(true);
    s.r.nudge({ kind: 'tagJob', id: 'j1', takeOver: false });
    await flush();
    expect(s.r.getState().phase).toBe('ringing');
    s.r.nudge({ kind: 'tagJob', id: 'j1', takeOver: true });
    await flush();
    expect(s.r.getState().phase).toBe('waitingTag');
  });

  it('a Console cancel nudge ends it and aborts the signal', async () => {
    let signal: AbortSignal | undefined;
    const s = setup((_j, ctx) => {
      signal = ctx.signal;
      return new Promise(() => undefined);
    });
    s.r.restore();
    await flush();
    s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
    expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'console' });
    expect(signal?.aborted).toBe(true);
  });

  it('the device cancel tells the server', async () => {
    const s = setup(pending().p);
    s.r.restore();
    await flush();
    s.r.cancel();
    expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
    expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'device' });
    s.r.dismiss();
    expect(s.r.getState().phase).toBe('idle');
  });

  it('a restore that finds no job closes a live one', async () => {
    const s = setup(pending().p);
    s.r.restore();
    await flush();
    s.set(null);
    s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'system' });
  });

  it('a written tag refetches and finishes when the job is done', async () => {
    const s = setup(async () => {
      s.set(job({ state: 'done', doneCount: 1 }));
      return { type: 'written', tag: 'T' };
    });
    s.r.restore();
    await flush();
    await flush();
    expect(s.r.getState().phase).toBe('done');
  });

  it('a written tag with more to do waits for the next tag', async () => {
    let n = 0;
    const s = setup(
      async () => {
        n += 1;
        if (n > 1) return new Promise<PerformResult>(() => undefined);
        s.set(job({ targetCount: 2, doneCount: 1, state: 'active' }));
        return { type: 'written' };
      },
      job({ targetCount: 2 }),
    );
    s.r.restore();
    await flush();
    await flush();
    expect(n).toBe(2);
    expect(s.r.getState().phase).toBe('waitingTag');
  });

  it('a written tag the server did not count stops instead of looping', async () => {
    const s = setup(async () => ({ type: 'written' }));
    s.r.restore();
    await flush();
    await flush();
    expect(s.r.getState()).toMatchObject({ phase: 'failed', canRetry: false });
  });

  it('polls current while the socket is down and stops when it opens', async () => {
    const s = setup(pending().p, null);
    s.r.setSocket(false);
    expect(s.api.currentTagJob).not.toHaveBeenCalled();
    s.fire(POLL_MS);
    await flush();
    expect(s.api.currentTagJob).toHaveBeenCalledTimes(1);
    s.fire(POLL_MS);
    await flush();
    expect(s.api.currentTagJob).toHaveBeenCalledTimes(2);
    s.r.setSocket(true);
    await flush();
    const n = s.api.currentTagJob.mock.calls.length;
    s.fire(POLL_MS);
    await flush();
    expect(s.api.currentTagJob).toHaveBeenCalledTimes(n);
  });

  it('a failed read keeps the state and records the failure', async () => {
    const s = setup(undefined, null);
    s.api.currentTagJob.mockRejectedValueOnce(new Error('x'));
    s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({ phase: 'idle', fail: { error: 'network' } });
  });
});
