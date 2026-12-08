import { describe, expect, it, vi } from 'vitest';
import {
  type ScanTagJob,
  TagJobAnyErrorCodeSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import {
  KEY_HOLD_LABEL,
  keyErrorCopy,
  keyProgressLabel,
} from '../../../shared/copy/tag-job-errors.ts';
import { ApiError } from '../../lib/errors.ts';
import { createKeyPerform, type KeyBridge } from './perform-key.ts';
import { createTagJobRunner } from './runner.ts';

const flush = () => new Promise((res) => setTimeout(res, 0));
const job = (over: Partial<ScanTagJob> = {}): ScanTagJob => ({
  id: 'j1',
  kind: 'key',
  state: 'pending',
  passTitle: null,
  tagHint: null,
  holderInitials: null,
  binding: null,
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  requestedByName: 'Sam',
  expiresAt: 9e12,
  takeOver: false,
  ...over,
});
const PART2 = 'bb'.repeat(38);
const SCRIPT = ['cc', 'dd', 'ee'];
const READ = { tech: 'iso14443-4', uid: '04AABBCCDDEE80', source: 'builtin' } as never;

/** A tag on a reader: answers the G-8 frames, part 1, part 2 and the script. `lose` drops it at one frame, once. */
function fakeBridge(
  o: {
    lose?: string;
    loseAlways?: boolean;
    hang?: boolean;
    refuseHold?: number;
    script?: string[];
    readBackLost?: boolean;
    refuse?: string;
    relay?: string;
    shortVersion?: boolean;
    partial?: string[];
    onApdu?: (frame: string) => void;
    auth?: (n: number) => string[];
  } = {},
) {
  const log: string[] = [];
  let lose = o.lose;
  let versionParts = 0;
  let holds = 0;
  const bridge: KeyBridge = {
    transport: 'builtin',
    open: async ({ signal }) =>
      o.hang
        ? new Promise((res) => signal.addEventListener('abort', () => res({ type: 'aborted' })))
        : { type: 'tag', session: 's1', uid: '04AABBCCDDEE80' },
    hold: async () => {
      log.push('hold');
      holds++;
      if (o.refuseHold === holds) return { type: 'refused', code: 'HOLD_UNVERIFIED' };
      return { type: 'ok', value: true };
    },
    apdu: async (_s, apdus) => {
      const f = apdus[0] ?? '';
      log.push(f.slice(0, 4));
      o.onApdu?.(f);
      if (lose && f.startsWith(lose)) {
        if (!o.loseAlways) lose = undefined;
        return { type: 'lost', ...(o.partial ? { partial: o.partial } : {}) };
      }
      if (o.relay && f.startsWith(o.relay)) return { type: 'relay' };
      if (o.refuse && f.startsWith(o.refuse)) return { type: 'refused', code: 'HOLD_EXPIRED' };
      if (f === '9060000000') return { type: 'ok', value: [`${'11'.repeat(7)}91AF`] };
      if (f === '90AF000000') {
        versionParts++;
        return {
          type: 'ok',
          value: [
            versionParts % 2
              ? `${'22'.repeat(7)}91AF`
              : `${'55'.repeat(o.shortVersion ? 13 : 14)}9100`,
          ],
        };
      }
      if (f === '903C0000010000') return { type: 'ok', value: [`${'33'.repeat(56)}9100`] };
      if (f === '9071000002000000') return { type: 'ok', value: [`${'44'.repeat(16)}91AF`] };
      return {
        type: 'ok',
        value: o.script && apdus.length > 1 ? o.script : apdus.map(() => '9100'),
      };
    },
    readBack: async () => (o.readBackLost ? { type: 'lost' } : { type: 'ok', value: READ }),
    end: () => log.push('end'),
  };
  return { bridge, log };
}

function fakeApi(over: Record<string, unknown> = {}) {
  let done = 0;
  const holdIds = new Map<string, string>();
  const api = {
    currentTagJob: vi.fn(async () => ({
      job: job({ targetCount: 2, doneCount: done, state: done >= 2 ? 'done' : 'pending' }),
    })),
    shownTagJob: vi.fn(async () => undefined),
    abortItem: vi.fn(async () => undefined),
    cancelTagJob: vi.fn(async () => undefined),
    // The same UID gets the same hold back, as an open keying is reused.
    startTagJobKeying: vi.fn(async (_id: string, body: { uid: string }) => {
      if (!holdIds.has(body.uid)) holdIds.set(body.uid, `h${holdIds.size + 1}`);
      return { holdId: holdIds.get(body.uid), expiresAt: 9e12 };
    }),
    startTagProgram: vi.fn(async (_body: { keyingId?: string }) => ({
      id: 'p1',
      resume: false,
      apdus: [PART2],
      expiresAt: 9e12,
    })),
    tagProgramAuth: vi.fn(async () => ({ next: 'script', apdus: SCRIPT, stopOn: '9100' })),
    tagProgramProbe: vi.fn(async (_id: string, _r: string[]) => ({
      next: 'script',
      apdus: SCRIPT,
      stopOn: '9100',
    })),
    tagProgramReauth: vi.fn(async (_id: string, _r: string[]) => ({ apdus: [PART2] })),
    tagProgramResult: vi.fn(async () => {
      done++;
      return { state: 'done', tag: null, binding: null, refusal: null };
    }),
    ...over,
  };
  return api;
}
const ctx = (api: ReturnType<typeof fakeApi>, signal = new AbortController().signal) => ({
  signal,
  api: api as never,
  id: () => 'idem-0001',
  onHolding: vi.fn(),
});

describe('createKeyPerform', () => {
  it('keys one tag: read, keyings, hold, part 1, start, hold, part 2, script, result with jobId', async () => {
    const { bridge, log } = fakeBridge();
    const api = fakeApi();
    const c = ctx(api);
    const r = await createKeyPerform(bridge)(job(), c);
    expect(r).toEqual({ type: 'written', tag: '04AABBCCDDEE80' });
    expect(log).toEqual([
      '9060',
      '90AF',
      '90AF',
      '903C',
      'hold',
      '9071',
      'hold',
      'bbbb',
      'cc',
      'end',
    ]);
    expect(api.startTagJobKeying).toHaveBeenCalledWith('j1', {
      idem: 'idem-0001',
      uid: '04AABBCCDDEE80',
      version: `${'11'.repeat(7)}${'22'.repeat(7)}${'55'.repeat(14)}`,
      sig: '33'.repeat(56),
      transport: 'builtin',
    });
    expect(api.startTagProgram).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'j1', keyingId: 'h1', auth1: '44'.repeat(16) }),
    );
    expect(api.tagProgramResult).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ jobId: 'j1' }),
    );
    expect(c.onHolding).toHaveBeenCalledOnce();
  });

  it('a tag lost after part 1 returns tagLost with its session; the next tap finishes on the same keying', async () => {
    const { bridge } = fakeBridge({ lose: 'bbbb' });
    const api = fakeApi();
    const perform = createKeyPerform(bridge);
    const first = await perform(job(), ctx(api));
    expect(first).toEqual({
      type: 'tagLost',
      tag: '04AABBCCDDEE80',
      session: { kind: 'program', id: 'p1' },
    });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
    const second = await perform(job(), ctx(api));
    expect(second).toMatchObject({ type: 'written' });
    const keyingIds = api.startTagProgram.mock.calls.map((c) => c[0].keyingId);
    expect(keyingIds).toEqual(['h1', 'h1']);
    expect(api.startTagJobKeying.mock.calls.map((c) => c[1].uid)).toEqual([
      '04AABBCCDDEE80',
      '04AABBCCDDEE80',
    ]);
    expect(api.tagProgramResult).toHaveBeenCalledOnce();
  });

  it('a bridge refusal of an APDU is refused, not lost', async () => {
    const { bridge } = fakeBridge({ refuse: '9071' });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toEqual({ type: 'refused', code: 'HOLD_EXPIRED', tag: '04AABBCCDDEE80' });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('an allow-list refusal of a frame is a relay failure, not a lost tag', async () => {
    const { bridge } = fakeBridge({ relay: 'cc' });
    const r = await createKeyPerform(bridge)(job(), ctx(fakeApi()));
    expect(r).toMatchObject({
      type: 'failed',
      code: 'TAG_PROGRAM_RELAY',
      session: { kind: 'program', id: 'p1' },
    });
  });

  it('a refused script frame is refused with its session', async () => {
    const { bridge } = fakeBridge({ refuse: 'cc' });
    const r = await createKeyPerform(bridge)(job(), ctx(fakeApi()));
    expect(r).toMatchObject({
      type: 'refused',
      code: 'HOLD_EXPIRED',
      session: { kind: 'program', id: 'p1' },
    });
  });

  it('a GetVersion answer of the wrong length is not genuine and keys nothing', async () => {
    const { bridge } = fakeBridge({ shortVersion: true });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'failed', code: 'TAG_NOT_GENUINE' });
    expect(api.startTagJobKeying).not.toHaveBeenCalled();
  });

  it('a tag lost at part 1 sends no /result', async () => {
    const { bridge } = fakeBridge({ lose: '9071' });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'tagLost' });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('a cancel once the tag is held lets it finish and posts /result', async () => {
    const abort = new AbortController();
    const { bridge } = fakeBridge({ onApdu: (f) => f.startsWith('bb') && abort.abort() });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api, abort.signal));
    expect(r).toEqual({ type: 'written', tag: '04AABBCCDDEE80' });
    expect(api.tagProgramResult).toHaveBeenCalledOnce();
  });

  it.each([
    [1, undefined],
    [2, { kind: 'program', id: 'p1' }],
  ])('a refused hold %i is a refusal with its code, not a lost tag', async (n, session) => {
    const { bridge, log } = fakeBridge({ refuseHold: n });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toEqual({
      type: 'refused',
      code: 'HOLD_UNVERIFIED',
      tag: '04AABBCCDDEE80',
      ...(session ? { session } : {}),
    });
    expect(keyErrorCopy('HOLD_UNVERIFIED')).toBe("Couldn't check this write. Try again.");
    expect(api.tagProgramResult).not.toHaveBeenCalled();
    expect(log).not.toContain('bbbb');
    expect(log.at(-1)).toBe('end');
  });

  it('a script answer other than 9100 sends no /result and carries the responses', async () => {
    const { bridge } = fakeBridge({ script: ['9100', '911E', '9100'] });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toEqual({
      type: 'failed',
      code: 'TAG_PROGRAM_FAILED',
      tag: '04AABBCCDDEE80',
      session: { kind: 'program', id: 'p1' },
      responses: ['9100', '911E', '9100'],
    });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('a script torn mid-way returns the answers so far', async () => {
    const { bridge } = fakeBridge({ lose: 'cc', partial: ['9100'] });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'tagLost', responses: ['9100'] });
  });

  it('a read-back lost after a clean script sends no /result and carries the responses', async () => {
    const { bridge } = fakeBridge({ readBackLost: true });
    const api = fakeApi();
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({
      type: 'tagLost',
      session: { kind: 'program', id: 'p1' },
      responses: ['9100', '9100', '9100'],
    });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('a cancel during the read-back ends cancelled, keeping the session and responses', async () => {
    const { bridge } = fakeBridge({ readBackLost: true });
    const api = fakeApi();
    const ac = new AbortController();
    const wrapped = {
      ...bridge,
      readBack: async (...a: Parameters<typeof bridge.readBack>) => {
        ac.abort();
        return bridge.readBack(...a);
      },
    };
    const r = await createKeyPerform(wrapped)(job(), ctx(api, ac.signal));
    expect(r).toMatchObject({
      type: 'cancelled',
      session: { kind: 'program', id: 'p1' },
      responses: ['9100', '9100', '9100'],
    });
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('a rejected /result fails with its code and is not resent', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      tagProgramResult: vi.fn(async () => {
        throw new ApiError({ status: 409, code: 'TAG_KNOWN', title: 'x' });
      }),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({
      type: 'failed',
      code: 'TAG_KNOWN',
      session: { kind: 'program', id: 'p1' },
      responses: ['9100', '9100', '9100'],
    });
    expect(api.tagProgramResult).toHaveBeenCalledOnce();
  });

  it('a /result lost on the network is resent once with the same body', async () => {
    const { bridge } = fakeBridge();
    let n = 0;
    const api = fakeApi({
      tagProgramResult: vi.fn(async () => {
        if (++n === 1) throw new ApiError({ status: 0, code: 'NETWORK', title: 'x' });
        return { state: 'done', tag: null, binding: null, refusal: null };
      }),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toEqual({ type: 'written', tag: '04AABBCCDDEE80' });
    expect(api.tagProgramResult).toHaveBeenCalledTimes(2);
    const calls = api.tagProgramResult.mock.calls as unknown as unknown[][];
    expect(calls[1]).toEqual(calls[0]);
  });

  it('a /result lost twice fails', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      tagProgramResult: vi.fn(async () => {
        throw new ApiError({ status: 0, code: 'NETWORK', title: 'x' });
      }),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({
      type: 'failed',
      code: 'TAG_PROGRAM_RELAY',
      session: { kind: 'program', id: 'p1' },
    });
    expect(api.tagProgramResult).toHaveBeenCalledTimes(2);
  });

  it('a probe step runs its frames, then the script', async () => {
    const { bridge, log } = fakeBridge();
    const api = fakeApi({
      tagProgramAuth: vi.fn(async () => ({ next: 'probe', apdus: ['aa01'] })),
      tagProgramProbe: vi.fn(async () => ({ next: 'script', apdus: SCRIPT, stopOn: '9100' })),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'written' });
    expect(api.tagProgramProbe).toHaveBeenCalledWith('p1', ['9100']);
    expect(log).toEqual(expect.arrayContaining(['aa01', 'cc']));
  });

  it('a reauth step sends the new part 2, then the script', async () => {
    const { bridge, log } = fakeBridge();
    const api = fakeApi({
      tagProgramAuth: vi
        .fn()
        .mockResolvedValueOnce({ next: 'reauth', apdus: ['ab01'] })
        .mockResolvedValueOnce({ next: 'script', apdus: SCRIPT, stopOn: '9100' }),
      tagProgramReauth: vi.fn(async () => ({ apdus: ['dd02'] })),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'written' });
    expect(api.tagProgramReauth).toHaveBeenCalledWith('p1', ['9100']);
    expect(log).toEqual(expect.arrayContaining(['ab01', 'dd02', 'cc']));
  });

  it('reauth that never settles fails TAG_PROGRAM_FAILED after the cap', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      tagProgramAuth: vi.fn(async () => ({ next: 'reauth', apdus: ['ab01'] })),
      tagProgramReauth: vi.fn(async () => ({ apdus: ['dd02'] })),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'failed', code: 'TAG_PROGRAM_FAILED' });
    expect(api.tagProgramAuth).toHaveBeenCalledTimes(4);
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it.each([
    'TAG_KEY_LIVE_ONLY',
    'TAG_DEVICE_CANNOT_KEY',
    'TAG_KEY_CAP_REACHED',
    'TAG_KEYSET_REQUIRED',
    'TAG_NOT_BLANK',
    'TAG_KNOWN',
    'TAG_JOB_TAG_RETRIES',
    'TAG_JOB_MISMATCH',
  ])('%s fails with its code and has words', async (code) => {
    expect(TagJobAnyErrorCodeSchema.options).toContain(code);
    expect(keyErrorCopy(code)?.length).toBeGreaterThan(5);
    const { bridge } = fakeBridge();
    const api = fakeApi({
      startTagJobKeying: vi.fn(async () => {
        throw new ApiError({ status: 409, code, title: code });
      }),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({ type: 'failed', code });
  });

  it('a start refused after the program began aborts that session through the runner', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      tagProgramAuth: vi.fn(async () => {
        throw new ApiError({ status: 409, code: 'TAG_NOT_BLANK', title: 'x' });
      }),
    });
    const r = await createKeyPerform(bridge)(job(), ctx(api));
    expect(r).toMatchObject({
      type: 'failed',
      code: 'TAG_NOT_BLANK',
      session: { kind: 'program', id: 'p1' },
    });
  });
});

describe('a key job in the runner', () => {
  const run = (bridge: KeyBridge, api: ReturnType<typeof fakeApi>) =>
    createTagJobRunner({
      api: api as never,
      perform: createKeyPerform(bridge),
      toFail: () => ({ error: 'network' }),
      setTimer: () => ({}),
      clearTimer: () => undefined,
      id: () => 'idem-0001',
      now: () => 1000,
    });

  it('runs a 2-tag job end to end with n of m and stops at the count', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi();
    const r = run(bridge, api);
    const shown: string[] = [];
    r.subscribe((s) => {
      if (s.job && s.phase === 'holding')
        shown.push(keyProgressLabel(s.job.doneCount + 1, s.job.targetCount));
    });
    r.restore();
    await flush();
    await flush();
    expect(api.tagProgramResult).toHaveBeenCalledTimes(2);
    expect(shown).toContain('Keying 1 of 2');
    expect(shown).toContain('Keying 2 of 2');
    expect(KEY_HOLD_LABEL).toBe('Keep holding');
    expect(api.tagProgramResult).not.toHaveBeenCalledTimes(3);
  });

  it('cancel while waiting for a tag sends no /result', async () => {
    const { bridge } = fakeBridge({ hang: true });
    const api = fakeApi();
    const r = run(bridge, api);
    r.restore();
    await flush();
    r.cancel();
    await flush();
    expect(r.getState().phase).toBe('cancelled');
    expect(api.tagProgramResult).not.toHaveBeenCalled();
  });

  it('a 4th attempt on the same tag is refused and the card offers no retry', async () => {
    const { bridge } = fakeBridge({ lose: '9071', loseAlways: true });
    let calls = 0;
    const api = fakeApi({
      startTagJobKeying: vi.fn(async () => {
        if (++calls > 3)
          throw new ApiError({ status: 409, code: 'TAG_JOB_TAG_RETRIES', title: 'x' });
        return { holdId: 'h1', expiresAt: 9e12 };
      }),
    });
    const r = run(bridge, api);
    r.restore();
    await flush();
    expect(r.getState()).toMatchObject({ phase: 'failed', reason: 'moved', canRetry: true });
    r.tryAgain();
    await flush();
    r.tryAgain();
    await flush();
    expect(r.getState()).toMatchObject({ phase: 'failed', canRetry: false });
    r.tryAgain();
    await flush();
    expect(api.startTagJobKeying).toHaveBeenCalledTimes(3);
  });

  it('a device-level refusal offers no Next tag', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      startTagJobKeying: vi.fn(async () => {
        throw new ApiError({ status: 409, code: 'TAG_DEVICE_CANNOT_KEY', title: 'x' });
      }),
    });
    const r = run(bridge, api);
    r.restore();
    await flush();
    expect(r.getState()).toMatchObject({ phase: 'failed', canRetry: false, canNext: false });
  });

  it('a refused hold ends as failed with a retry', async () => {
    const { bridge } = fakeBridge({ refuseHold: 1 });
    const api = fakeApi();
    const r = run(bridge, api);
    r.restore();
    await flush();
    expect(r.getState()).toMatchObject({
      phase: 'failed',
      code: 'HOLD_UNVERIFIED',
      reason: 'failed',
      canRetry: true,
    });
  });

  it('a key job with spares goes on with another tag after the retries ran out', async () => {
    const { bridge } = fakeBridge();
    const api = fakeApi({
      startTagJobKeying: vi.fn(async () => {
        throw new ApiError({ status: 409, code: 'TAG_JOB_TAG_RETRIES', title: 'x' });
      }),
    });
    const r = run(bridge, api);
    r.restore();
    await flush();
    expect(r.getState()).toMatchObject({
      phase: 'failed',
      code: 'TAG_JOB_TAG_RETRIES',
      canRetry: false,
      canNext: true,
    });
  });
});
