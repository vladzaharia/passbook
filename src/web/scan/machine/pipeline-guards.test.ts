import { beforeEach, describe, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';
import { createRunner } from './commands.ts';
import { fixtureInput, fixtureState } from './fixtures.test-support.ts';
import type { MachineState } from './internal.ts';
import {
  answerOf,
  at,
  cmdsOf,
  hasCmd,
  readOf,
  requestKey,
  resetIds,
  step,
} from './reduce.test-support.ts';
import { fakeClock, fakeDeps, flush } from './store.test-support.ts';
import type { ScanState } from './types.ts';

beforeEach(resetIds);

const pipeOf = (s: ScanState) => (s as MachineState).pipe ?? null;
const sigOf = (s: ScanState) => ('input' in s.loop ? s.loop.input.sig : s.loop.s);
const tick = (s: ScanState, ms: number) => step(s, { type: 'tick' }, at(ms));

function firstRead(over: Partial<ScanState> = {}) {
  const a = step(fixtureState(over), readOf('AAAA1111'), at(0));
  return { state: a.state, keyA: requestKey(a.cmds) };
}

describe('a one-shot arm goes to one person', () => {
  const redeem = { type: 'arm' as const, actionId: 'redeem', amount: 1, sticky: false };

  it('parks the next code instead of sending the arm again', () => {
    const armed = step(fixtureState(), redeem, at(0)).state;
    const a = step(armed, readOf('AAAA1111'), at(1));
    const b = step(a.state, readOf('BBBB2222'), at(10));
    expect(cmdsOf(b.cmds, 'act')).toHaveLength(0);
    expect(pipeOf(b.state)).toBeNull();
    expect(b.state.loop).toMatchObject({ s: 'checking', next: { sig: 'c:BBBB2222' } });
    const ok = step(b.state, answerOf(requestKey(a.cmds)), at(100));
    const begun = tick(ok.state, 100 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT);
    const act = cmdsOf(begun.cmds, 'act')[0];
    expect(act).toMatchObject({ draft: 'auto' });
  });

  it('a sticky arm pipes, and the sent draft is the one a needs_approval re-sends', () => {
    const sticky = { ...redeem, sticky: true };
    const armed = step(fixtureState(), sticky, at(0)).state;
    const a = step(armed, readOf('AAAA1111'), at(1));
    const b = step(a.state, readOf('BBBB2222'), at(10));
    expect(cmdsOf(b.cmds, 'act')).toHaveLength(1);
    const disarmed = step(b.state, { type: 'disarm' }, at(20)).state;
    const first = step(disarmed, answerOf(requestKey(a.cmds)), at(30));
    const second = step(
      first.state,
      answerOf(requestKey(b.cmds), 'heads_up', 'needs_approval'),
      at(30 + SCAN_TIMING.OK_MIN_DISPLAY),
    );
    const l = tick(second.state, 30 + SCAN_TIMING.OK_MIN_DISPLAY).state.loop;
    expect(l).toMatchObject({ s: 'verdict', draft: { actionId: 'redeem', amount: 1 } });
  });
});

describe('refusals are never cut by the next read', () => {
  it('a different code at +151 ms waits for the hold, then goes', () => {
    const { state, keyA } = firstRead();
    const v = step(state, answerOf(keyA, 'refused', 'voided'), at(100));
    const b = step(v.state, readOf('BBBB2222'), at(100 + 151));
    expect(cmdsOf(b.cmds, 'act')).toHaveLength(0);
    expect(sigOf(tick(b.state, 100 + 151).state)).toBe('c:AAAA1111');
    expect(sigOf(tick(b.state, 100 + SCAN_TIMING.REFUSED_HOLD - 1).state)).toBe('c:AAAA1111');
    const closed = tick(b.state, 100 + SCAN_TIMING.REFUSED_HOLD);
    expect(cmdsOf(closed.cmds, 'act')).toHaveLength(1);
    expect(sigOf(closed.state)).toBe('c:BBBB2222');
  });

  it('a tap lets the parked code go', () => {
    const { state, keyA } = firstRead();
    const v = step(state, answerOf(keyA, 'refused', 'voided'), at(100));
    const b = step(v.state, readOf('BBBB2222'), at(300));
    const tapped = step(b.state, { type: 'dismiss' }, at(400));
    expect(cmdsOf(tapped.cmds, 'act')).toHaveLength(1);
  });

  it('an ok is still replaced at +150 ms', () => {
    const { state, keyA } = firstRead();
    const v = step(state, answerOf(keyA), at(100));
    const b = step(v.state, readOf('BBBB2222'), at(100 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT));
    expect(cmdsOf(b.cmds, 'act')).toHaveLength(1);
  });
});

describe('read order holds when the loop leaves by another path', () => {
  function memberWithPipe() {
    const { state, keyA } = firstRead();
    const b = step(state, readOf('BBBB2222'), at(10));
    const m = step(b.state, answerOf(keyA, 'ready'), at(100));
    return { m, keyB: requestKey(b.cmds) };
  }

  it('a card with a request behind it parks the next read instead of beginning it', () => {
    const { m } = memberWithPipe();
    expect(m.state.loop.s).toBe('member');
    const c = step(m.state, readOf('CCCC3333'), at(200));
    expect(cmdsOf(c.cmds, 'act')).toHaveLength(0);
    expect(c.state.loop).toMatchObject({ s: 'member', held: { sig: 'c:CCCC3333' } });
  });

  it('a held reply is not shown over the card, and closing it shows the reply', () => {
    const { m, keyB } = memberWithPipe();
    const r = step(m.state, answerOf(keyB), at(200));
    expect(r.state.loop.s).toBe('member');
    const closed = step(r.state, { type: 'dismiss' }, at(300));
    expect(sigOf(closed.state)).toBe('c:BBBB2222');
  });

  it('closing it with no reply yet hands the slot to the request, spinner from now', () => {
    const { m } = memberWithPipe();
    const closed = step(m.state, { type: 'dismiss' }, at(5000));
    expect(closed.state.loop).toMatchObject({ s: 'checking', since: at(5000), slow: false });
    expect(pipeOf(closed.state)).toBeNull();
  });

  it('an assign card does not open over a request in flight', () => {
    const { state } = firstRead();
    const b = step(state, readOf('BBBB2222'), at(10));
    const r = step(b.state, { type: 'assign.open', from: 'menu' }, at(20));
    expect((r.state as MachineState).assign ?? null).toBeNull();
    expect(pipeOf(r.state)).not.toBeNull();
  });
});

describe('a read parked behind an applying request survives', () => {
  it('override keeps the parked read and begins it after the answer', () => {
    const { state, keyA } = firstRead();
    const v = step(state, answerOf(keyA, 'heads_up', 'already_done'), at(100)).state;
    const parked = step(v, readOf('BBBB2222'), at(200)).state;
    const o = step(parked, { type: 'override', actionId: 'check_in' }, at(300));
    expect(o.state.loop).toMatchObject({ s: 'applying', next: { sig: 'c:BBBB2222' } });
    const done = step(o.state, answerOf(requestKey(o.cmds)), at(400));
    expect(done.state.loop).toMatchObject({ s: 'verdict', next: { sig: 'c:BBBB2222' } });
  });

  it('logs when a parked read replaces another', () => {
    const { state } = firstRead();
    const b = step(state, readOf('BBBB2222'), at(10));
    const c = step(b.state, readOf('CCCC3333'), at(20));
    expect(hasCmd(c.cmds, 'log')).toBe(false);
    const d = step(c.state, readOf('DDDD4444'), at(30));
    expect(cmdsOf(d.cmds, 'log')).toEqual([{ c: 'log', code: 'scan.read.dropped' }]);
  });
});

describe('the retry key', () => {
  it('a piped code never shares the open request key', () => {
    const entry = {
      key: 'k1',
      sig: 'p:P',
      passId: 'P',
      draft: { actionId: 'auto', amount: null },
      at: at(-100),
      state: 'retrying' as const,
    };
    const s = fixtureState({ unsure: [entry] });
    const a = step(
      s,
      {
        type: 'read',
        input: fixtureInput({
          code: 'AAAA1111',
          sig: 'c:AAAA1111',
          id: 'ida',
          passId: 'P',
          at: at(0),
        }),
      },
      at(0),
    );
    expect(requestKey(a.cmds)).toBe('k1');
    const b = step(
      a.state,
      {
        type: 'read',
        input: fixtureInput({
          code: 'BBBB2222',
          sig: 'c:BBBB2222',
          id: 'idb',
          passId: 'P',
          at: at(10),
        }),
      },
      at(10),
    );
    expect(cmdsOf(b.cmds, 'act')).toHaveLength(0);
    expect(pipeOf(b.state)).toBeNull();
  });
});

describe('request bodies', () => {
  it('none stay in memory after answered acts', async () => {
    const clock = fakeClock();
    const { deps } = fakeDeps(clock);
    const host = { state: () => fixtureState(), dispatch: () => undefined, beat: () => undefined };
    const runner = createRunner(deps, host);
    for (let i = 0; i < 5; i++)
      runner.run([{ c: 'act', key: `k${i}`, input: fixtureInput({ id: `i${i}` }), draft: 'auto' }]);
    expect(runner.bodyCount()).toBe(5);
    await flush();
    expect(runner.bodyCount()).toBe(0);
  });
});

describe('a piped request that fails', () => {
  it('keeps its body until the retry is answered, then empties', async () => {
    const clock = fakeClock();
    const { deps, api } = fakeDeps(clock);
    let current = { pipe: { key: 'kB' }, unsure: [] as { key: string; state: string }[] };
    const host = {
      state: () => ({ ...fixtureState(), ...current }) as unknown as ScanState,
      dispatch: () => undefined,
      beat: () => undefined,
    };
    const runner = createRunner(deps, host);
    api.act.mockRejectedValueOnce(new Error('offline'));
    runner.run([{ c: 'act', key: 'kB', input: fixtureInput({ id: 'iB' }), draft: 'auto' }]);
    await flush();
    expect(runner.bodyCount()).toBe(1);
    current = { pipe: null as never, unsure: [{ key: 'kB', state: 'retrying' }] };
    const retry = runner.retryUnsure();
    current = { pipe: null as never, unsure: [] };
    await retry;
    await flush();
    expect(api.act).toHaveBeenCalledTimes(2);
    const [first, second] = api.act.mock.calls.map((c) => c[0]);
    expect(second).toEqual(first);
    expect(second?.idempotencyKey).toBe('kB');
    expect(runner.bodyCount()).toBe(0);
  });
});
