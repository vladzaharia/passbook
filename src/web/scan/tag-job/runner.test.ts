import { describe, expect, it, vi } from 'vitest';
import { type ScanTagJob, TAG_JOB_IDLE_MS } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TAG_HOLD_MAX_WINDOW_MS } from '../../../shared/contracts/nfc-tag-writes.ts';
import {
  createTagJobRunner,
  EXPIRY_GRACE_MS,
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
    abortItem: vi.fn(async () => undefined),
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
    now: () => 1000,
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
    const s = setup(async () => ({
      type: 'tagLost',
      tag: 'T',
      session: { kind: 'write', id: 'w1' },
    }));
    s.r.restore();
    await flush();
    expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w1' }, 'moved', {});
    expect(s.r.getState()).toMatchObject({ phase: 'failed', reason: 'moved', canRetry: true });
  });

  it('the third start on one tag ends retries', async () => {
    const s = setup(async () => ({
      type: 'failed',
      code: 'TAG_READ_ONLY',
      tag: 'T',
      session: { kind: 'write', id: 'w' },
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
    expect(s.api.abortItem).toHaveBeenLastCalledWith({ kind: 'write', id: 'w' }, 'failed', {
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
    await flush();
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

  it('a confirmed final compact write finishes when the live job disappears', async () => {
    const s = setup(
      async () => {
        s.set(null);
        return { type: 'written' };
      },
      job({ compact: true }),
    );
    await s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({
      phase: 'done',
      endedBy: null,
      job: { id: 'j1', state: 'done', doneCount: 1 },
    });
    expect(s.api.cancelTagJob).not.toHaveBeenCalled();
  });

  it.each(['written', 'failed', 'cancelled'] as const)(
    'an empty refresh during a final compact hold waits for the %s outcome',
    async (outcome) => {
      const hold = pending();
      const s = setup(
        (j, ctx) => {
          ctx.onHolding();
          return hold.p(j, ctx);
        },
        job({ compact: true }),
      );
      await s.r.restore();
      s.set(null);
      await s.r.restore();
      expect(s.r.getState().phase).toBe('holding');
      if (outcome === 'cancelled') s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      hold.finish(
        outcome === 'failed'
          ? { type: 'failed', code: 'TAG_READBACK_MISMATCH' }
          : { type: 'written' },
      );
      await flush();
      expect(s.r.getState().phase).toBe(outcome === 'written' ? 'done' : outcome);
      expect(s.r.getState().job?.doneCount).toBe(outcome === 'written' ? 1 : 0);
    },
  );

  it.each([job(), job({ compact: true, targetCount: 2 })])(
    'a missing job after a non-compact or non-final write still cancels',
    async (first) => {
      const s = setup(async () => {
        s.set(null);
        return { type: 'written' };
      }, first);
      await s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'system' });
    },
  );

  it('a different live job after a compact receipt takes over without inheriting its count', async () => {
    const s = setup(
      async (current) => {
        if (current.id === 'j2') return new Promise<PerformResult>(() => undefined);
        s.set(job({ id: 'j2' }));
        return { type: 'written' };
      },
      job({ compact: true }),
    );
    await s.r.restore();
    await flush();
    expect(s.r.getState()).toMatchObject({
      phase: 'waitingTag',
      job: { id: 'j2', doneCount: 0 },
    });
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
    expect(s.r.getState()).toMatchObject({
      phase: 'failed',
      code: 'TAG_JOB_COUNT_MISMATCH',
      canRetry: false,
    });
    expect(s.api.currentTagJob).toHaveBeenCalledTimes(3);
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

  it('onHolding then written goes on to the next tag', async () => {
    let n = 0;
    const s = setup(
      async (_j, ctx) => {
        n += 1;
        if (n > 1) return new Promise<PerformResult>(() => undefined);
        ctx.onHolding();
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

  it('a read that races the written tag re-reads once and goes on', async () => {
    let n = 0;
    let reads = 0;
    const s = setup(
      async () => {
        n += 1;
        return n > 1 ? new Promise<PerformResult>(() => undefined) : { type: 'written' };
      },
      job({ targetCount: 2 }),
    );
    s.api.currentTagJob.mockImplementation(async () => {
      reads += 1;
      return {
        job:
          reads >= 3
            ? job({ targetCount: 2, doneCount: 1, state: 'active' })
            : job({ targetCount: 2 }),
      };
    });
    s.r.restore();
    await flush();
    await flush();
    expect(n).toBe(2);
  });

  describe('mid-write ends', () => {
    function held(result: PerformResult) {
      let release: (r: PerformResult) => void = () => undefined;
      let signal: AbortSignal | undefined;
      const s = setup((_j, ctx) => {
        signal = ctx.signal;
        ctx.onHolding();
        return new Promise<PerformResult>((res) => {
          release = res;
        });
      });
      return { s, release: () => release(result), signal: () => signal };
    }
    it('a Console cancel while holding lets the item finish, then ends', async () => {
      const h = held({
        type: 'failed',
        code: 'TAG_READ_ONLY',
        session: { kind: 'write', id: 'w' },
      });
      h.s.r.restore();
      await flush();
      h.s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      expect(h.s.r.getState()).toMatchObject({ phase: 'holding', ending: true });
      expect(h.signal()?.aborted).toBe(false);
      h.release();
      await flush();
      expect(h.s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'failed', {
        code: 'TAG_READ_ONLY',
      });
      expect(h.s.r.getState()).toMatchObject({
        phase: 'cancelled',
        endedBy: 'console',
        ending: false,
      });
    });
    it('a written tag under a pending cancel does not go on', async () => {
      const h = held({ type: 'written' });
      h.s.r.restore();
      await flush();
      h.s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      h.release();
      await flush();
      expect(h.s.r.getState().phase).toBe('cancelled');
      expect(h.s.api.currentTagJob).toHaveBeenCalledTimes(1);
    });
    it('a read that finds the job expired while holding waits for the item', async () => {
      const h = held({ type: 'tagLost', session: { kind: 'write', id: 'w' } });
      h.s.r.restore();
      await flush();
      h.s.set(job({ state: 'expired' }));
      h.s.r.restore();
      await flush();
      expect(h.s.r.getState().phase).toBe('holding');
      h.release();
      await flush();
      expect(h.s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'moved', {});
      expect(h.s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'system' });
    });
    it('the device cancel while holding tells the server and ends after the tag', async () => {
      const h = held({ type: 'written' });
      h.s.r.restore();
      await flush();
      h.s.r.cancel();
      expect(h.s.api.cancelTagJob).toHaveBeenCalledWith('j1');
      expect(h.s.r.getState().phase).toBe('holding');
      h.release();
      await flush();
      expect(h.s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'device' });
    });
    it('a session that returns after the wait ended is still aborted', async () => {
      let release: (r: PerformResult) => void = () => undefined;
      const s = setup(() => new Promise<PerformResult>((res) => (release = res)));
      s.r.restore();
      await flush();
      s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      release({ type: 'failed', code: 'TAG_READ_ONLY', session: { kind: 'program', id: 'p1' } });
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'program', id: 'p1' }, 'cancelled', {
        code: 'TAG_READ_ONLY',
      });
    });
  });

  it('take-over is forgotten when the job ends', async () => {
    const s = setup(pending().p);
    s.r.setBusy(true);
    s.r.nudge({ kind: 'tagJob', id: 'j1', takeOver: true });
    await flush();
    s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
    s.r.dismiss();
    s.set(job({ id: 'j2' }));
    s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
    await flush();
    expect(s.r.getState().phase).toBe('ringing');
  });

  describe('codes', () => {
    const fails = (code: string, kind: ScanTagJob['kind'] = 'write') =>
      setup(async () => ({ type: 'failed', code: code as never, tag: 'T' }), job({ kind }));
    it('a job-over code reads and closes', async () => {
      const s = fails('TAG_JOB_ENDED');
      s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({
        phase: 'cancelled',
        endedBy: 'system',
        canRetry: false,
      });
      expect(s.api.currentTagJob.mock.calls.length).toBeGreaterThan(1);
    });
    it.each(['TAG_JOB_TAG_RETRIES', 'TAG_ALREADY_ASSIGNED', 'TAG_PASSWORD_LOCKED'])(
      '%s allows no retry',
      async (code) => {
        const s = fails(code);
        s.r.restore();
        await flush();
        expect(s.r.getState()).toMatchObject({ phase: 'failed', code, canRetry: false });
      },
    );
    it('another code can retry', async () => {
      const s = fails('TAG_READ_ONLY');
      s.r.restore();
      await flush();
      expect(s.r.getState().canRetry).toBe(true);
    });
    it('a spares job goes on with another tag after the retries ran out', async () => {
      const perform = vi.fn(async () => ({
        type: 'failed' as const,
        code: 'TAG_JOB_TAG_RETRIES' as const,
        tag: 'T',
      }));
      const s = setup(perform, job({ kind: 'spares', targetCount: 3 }));
      s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({ canRetry: false, canNext: true });
      s.r.nextTag();
      await flush();
      expect(perform).toHaveBeenCalledTimes(2);
    });
    it('a throwing perform fails with no retry and a stable log', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const s = setup(async () => {
        throw new Error('x');
      });
      s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'failed', canRetry: false });
      expect(info).toHaveBeenCalledWith('scan.tag_job.perform_threw');
      info.mockRestore();
    });
  });

  describe('timers', () => {
    it('reads again when the job expires', async () => {
      const s = setup(pending().p, job({ expiresAt: 6000 }));
      s.r.restore();
      await flush();
      s.set(job({ expiresAt: 6000, state: 'expired' }));
      s.fire(5000 + EXPIRY_GRACE_MS);
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'system' });
    });
    it('no tag for 120 s times out', async () => {
      let signal: AbortSignal | undefined;
      const s = setup((_j, ctx) => {
        signal = ctx.signal;
        return new Promise(() => undefined);
      });
      s.r.restore();
      await flush();
      s.fire(TAG_JOB_IDLE_MS);
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'timeout' });
      expect(signal?.aborted).toBe(true);
      expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
    });
    it('holding stops the idle window', async () => {
      const s = setup((_j, ctx) => {
        ctx.onHolding();
        return new Promise(() => undefined);
      });
      s.r.restore();
      await flush();
      s.fire(TAG_JOB_IDLE_MS);
      expect(s.r.getState().phase).toBe('holding');
    });
  });

  describe('finished cards', () => {
    it('dismiss reads again and shows a job that came meanwhile', async () => {
      const s = setup(async () => ({ type: 'unavailable' }));
      s.r.restore();
      await flush();
      s.set(job({ id: 'j2' }));
      s.r.dismiss();
      await flush();
      expect(s.r.getState().job?.id).toBe('j2');
    });
    it('a different live job replaces a finished card; the dismissed one does not return', async () => {
      const s = setup(async () => ({ type: 'unavailable' }));
      s.r.restore();
      await flush();
      s.set(job({ id: 'j2' }));
      s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
      await flush();
      expect(s.r.getState().job?.id).toBe('j2');
      s.r.dismiss();
      s.set(job({ id: 'j2', state: 'done' }));
      s.r.restore();
      await flush();
      await flush();
      expect(s.r.getState().phase).toBe('idle');
    });
  });

  describe('results', () => {
    it('a program session aborts on its own route with the device cancel', async () => {
      const s = setup(async () => ({
        type: 'cancelled',
        session: { kind: 'program', id: 'p1' },
        responses: ['9000'],
      }));
      s.r.restore();
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'program', id: 'p1' }, 'cancelled', {
        responses: ['9000'],
      });
      expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'device' });
    });
    it('a timeout aborts as timeout and may retry', async () => {
      const s = setup(async () => ({ type: 'timeout', session: { kind: 'write', id: 'w' } }));
      s.r.restore();
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'timeout', {});
      expect(s.r.getState()).toMatchObject({ phase: 'failed', canRetry: true });
    });
  });

  describe('re-check fixes', () => {
    const held = () => {
      let release: (r: PerformResult) => void = () => undefined;
      const perform = vi.fn((_j: ScanTagJob, ctx: { onHolding(): void }) => {
        ctx.onHolding();
        return new Promise<PerformResult>((res) => {
          release = res;
        });
      });
      return { perform, release: (r: PerformResult) => release(r) };
    };
    const info = () => vi.spyOn(console, 'info').mockImplementation(() => undefined);

    it('N1: a new job during a cancelled hold runs once the item ended', async () => {
      const h = held();
      const s = setup(h.perform as Perform);
      s.r.restore();
      await flush();
      s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      s.set(job({ id: 'j2' }));
      s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
      await flush();
      expect(s.r.getState().job?.id).toBe('j1');
      h.release({ type: 'written' });
      await flush();
      await flush();
      expect(h.perform).toHaveBeenCalledTimes(2);
      expect(s.r.getState().job?.id).toBe('j2');
      expect(s.r.getState().phase).toBe('holding');
    });
    it('N1: a different live job ends a waiting one and runs', async () => {
      let n = 0;
      const s = setup(() => {
        n += 1;
        return new Promise<PerformResult>(() => undefined);
      });
      s.r.restore();
      await flush();
      s.set(job({ id: 'j2' }));
      s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
      await flush();
      await flush();
      expect(n).toBe(2);
      expect(s.r.getState().job?.id).toBe('j2');
    });
    it('N2: a perform that never returns ends at the hold ceiling; its late result is aborted', async () => {
      const log = info();
      const h = held();
      const s = setup(h.perform as Perform);
      s.r.restore();
      await flush();
      s.fire(TAG_HOLD_MAX_WINDOW_MS + 10_000);
      expect(s.r.getState()).toMatchObject({ phase: 'failed', canRetry: false });
      expect(log).toHaveBeenCalledWith('scan.tag_job.hold_stuck');
      expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
      h.release({ type: 'failed', code: 'TAG_READ_ONLY', session: { kind: 'write', id: 'w' } });
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'timeout', {
        code: 'TAG_READ_ONLY',
      });
      log.mockRestore();
    });
    it('N3: dismissing a failed card of a live job cancels it on the server', async () => {
      const s = setup(async () => ({
        type: 'failed',
        code: 'TAG_ALREADY_ASSIGNED' as never,
        tag: 'T',
      }));
      s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'failed', canRetry: false });
      s.r.dismiss();
      expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
    });
    it('N4: a late session after the idle timeout is aborted as timeout', async () => {
      let release: (r: PerformResult) => void = () => undefined;
      const s = setup(() => new Promise<PerformResult>((res) => (release = res)));
      s.r.restore();
      await flush();
      s.fire(TAG_JOB_IDLE_MS);
      release({ type: 'failed', code: 'TAG_READ_ONLY', session: { kind: 'write', id: 'w' } });
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'timeout', {
        code: 'TAG_READ_ONLY',
      });
    });
    it('N5: a cancelled result under a Console end sends no second cancel and keeps endedBy', async () => {
      const h = held();
      const s = setup(h.perform as Perform);
      s.r.restore();
      await flush();
      s.r.nudge({ kind: 'tagJobCancelled', id: 'j1' });
      h.release({ type: 'cancelled', session: { kind: 'write', id: 'w' } });
      await flush();
      expect(s.api.cancelTagJob).not.toHaveBeenCalled();
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'console' });
    });
    it('N6: failed reads after a written tag log a distinct code and are read again later', async () => {
      const log = info();
      let n = 0;
      const perform = vi.fn(async () => ({ type: 'written' as const }));
      const s = setup(perform, job({ targetCount: 2 }));
      s.api.currentTagJob.mockImplementation(async () => {
        n += 1;
        if (n === 2 || n === 3) throw new Error('offline');
        return { job: job({ targetCount: 2, doneCount: n > 3 ? 1 : 0 }) };
      });
      s.r.restore();
      await flush();
      await flush();
      expect(s.r.getState().phase).toBe('idle');
      expect(log).toHaveBeenCalledWith('scan.tag_job.read_failed');
      expect(log).not.toHaveBeenCalledWith('scan.tag_job.count_mismatch');
      s.fire(POLL_MS);
      await flush();
      await flush();
      expect(perform).toHaveBeenCalledTimes(2);
      log.mockRestore();
    });
    it('N7: a job that ended on the server while holding is not marked ending', async () => {
      const h = held();
      const s = setup(h.perform as Perform);
      s.r.restore();
      await flush();
      s.set(job({ state: 'done' }));
      s.r.restore();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'holding', ending: false });
      h.release({ type: 'written' });
      await flush();
      expect(s.r.getState().phase).toBe('done');
    });
    it('R1: a stale post-written read does not touch a later job', async () => {
      const resolvers: ((v: { job: ScanTagJob | null }) => void)[] = [];
      let n = 0;
      let performs = 0;
      const s = setup(async () => {
        performs += 1;
        return performs === 1 ? { type: 'written' } : new Promise<PerformResult>(() => undefined);
      });
      s.api.currentTagJob.mockImplementation(() => {
        n += 1;
        if (n === 2) return new Promise((res) => resolvers.push(res)) as never;
        return Promise.resolve({ job: job({ id: n === 1 ? 'j1' : 'j2' }) });
      });
      s.r.restore();
      await flush();
      s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
      await flush();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'waitingTag' });
      expect(s.r.getState().job?.id).toBe('j2');
      resolvers[0]?.({ job: null });
      await flush();
      await flush();
      expect(s.r.getState()).toMatchObject({ phase: 'waitingTag' });
      expect(s.r.getState().job?.id).toBe('j2');
      expect(performs).toBe(2);
      expect(s.api.cancelTagJob).not.toHaveBeenCalled();
    });
    it('R3: dismissing after hold_stuck sends no second cancel', async () => {
      const log = info();
      const h = held();
      const s = setup(h.perform as Perform);
      s.r.restore();
      await flush();
      s.fire(TAG_HOLD_MAX_WINDOW_MS + 10_000);
      s.r.dismiss();
      expect(s.api.cancelTagJob).toHaveBeenCalledTimes(1);
      log.mockRestore();
    });
    it('R4: a late session keeps the reason of its own item', async () => {
      const releases: ((r: PerformResult) => void)[] = [];
      const s = setup(() => new Promise<PerformResult>((res) => releases.push(res)));
      s.r.restore();
      await flush();
      s.fire(TAG_JOB_IDLE_MS);
      s.set(job({ id: 'j2' }));
      s.r.nudge({ kind: 'tagJob', id: 'j2', takeOver: false });
      await flush();
      s.r.nudge({ kind: 'tagJobCancelled', id: 'j2' });
      releases[0]?.({ type: 'failed', code: 'TAG_READ_ONLY', session: { kind: 'write', id: 'w' } });
      await flush();
      expect(s.api.abortItem).toHaveBeenCalledWith({ kind: 'write', id: 'w' }, 'timeout', {
        code: 'TAG_READ_ONLY',
      });
    });
    it('R5: a cancel during the idle gap after a failed read is accepted', async () => {
      const log = info();
      let n = 0;
      const s = setup(async () => ({ type: 'written' as const }), job({ targetCount: 2 }));
      s.api.currentTagJob.mockImplementation(async () => {
        n += 1;
        if (n === 2 || n === 3) throw new Error('offline');
        return { job: job({ targetCount: 2 }) };
      });
      s.r.restore();
      await flush();
      await flush();
      expect(s.r.getState().phase).toBe('idle');
      s.r.cancel();
      expect(s.r.getState()).toMatchObject({ phase: 'cancelled', endedBy: 'device' });
      expect(s.api.cancelTagJob).toHaveBeenCalledWith('j1');
      log.mockRestore();
    });
    it('N10: a refresh landing during the post-written read does not break the count', async () => {
      const resolvers: ((v: { job: ScanTagJob }) => void)[] = [];
      let n = 0;
      let performs = 0;
      const s = setup(
        async () => {
          performs += 1;
          return performs === 1 ? { type: 'written' } : new Promise<PerformResult>(() => undefined);
        },
        job({ targetCount: 2 }),
      );
      s.api.currentTagJob.mockImplementation(() => {
        n += 1;
        if (n === 2) return new Promise((res) => resolvers.push(res)) as never;
        return Promise.resolve({ job: job({ targetCount: 2, doneCount: n === 1 ? 0 : 1 }) });
      });
      s.r.restore();
      await flush();
      s.r.nudge({ kind: 'tagJob', id: 'j1', takeOver: false });
      await flush();
      resolvers[0]?.({ job: job({ targetCount: 2, doneCount: 0 }) });
      await flush();
      await flush();
      expect(performs).toBe(2);
      expect(s.r.getState().phase).not.toBe('failed');
    });
  });
});
