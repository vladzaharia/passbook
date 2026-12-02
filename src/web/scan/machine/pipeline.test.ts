import { beforeEach, describe, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';
import { fixtureState } from './fixtures.test-support.ts';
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
import type { Loop, ScanState } from './types.ts';

beforeEach(resetIds);

const pipeOf = (s: ScanState) => (s as MachineState).pipe ?? null;
const MIN = SCAN_TIMING.OK_MIN_DISPLAY;
const tick = (s: ScanState, ms: number) => step(s, { type: 'tick' }, at(ms));
const shownSig = (s: ScanState) => {
  const l: Loop = s.loop;
  return l.s === 'verdict' ? l.input.sig : l.s;
};

/** A read at 0 and B read at 10: both in flight. */
function twoInFlight() {
  const a = step(fixtureState(), readOf('AAAA1111'), at(0));
  const keyA = requestKey(a.cmds);
  const b = step(a.state, readOf('BBBB2222'), at(10));
  return { state: b.state, keyA, keyB: requestKey(b.cmds), bCmds: b.cmds };
}

describe('pipelining', () => {
  it('sends a different code while one checks, under its own key', () => {
    const { keyA, keyB, bCmds } = twoInFlight();
    expect(keyB).not.toBe(keyA);
    expect(cmdsOf(bCmds, 'act')).toHaveLength(1);
  });

  it('shows out-of-order answers in read order, the second after the first minimum display', () => {
    const { state, keyA, keyB } = twoInFlight();
    const b = step(state, answerOf(keyB), at(100));
    expect(b.state.loop.s).toBe('checking');
    expect(hasCmd(b.cmds, 'card.rise')).toBe(false);
    const a = step(b.state, answerOf(keyA), at(300));
    expect(shownSig(a.state)).toBe('c:AAAA1111');
    expect(tick(a.state, 300 + MIN - 1).state.loop).toMatchObject({ input: { sig: 'c:AAAA1111' } });
    const second = tick(a.state, 300 + MIN);
    expect(shownSig(second.state)).toBe('c:BBBB2222');
    expect(hasCmd(second.cmds, 'card.swap')).toBe(true);
    expect(pipeOf(second.state)).toBeNull();
  });

  it('the ok band shrinks when the next verdict lands', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA), at(100));
    expect(a.state.loop).toMatchObject({ closeAt: at(100 + SCAN_TIMING.OK_HOLD) });
    const early = step(a.state, answerOf(keyB), at(100 + MIN - 50));
    expect(shownSig(early.state)).toBe('c:AAAA1111');
    const late = step(a.state, answerOf(keyB), at(100 + MIN + 100));
    expect(shownSig(late.state)).toBe('c:BBBB2222');
    expect(late.state.loop).toMatchObject({ closeAt: at(100 + MIN + 100 + SCAN_TIMING.OK_HOLD) });
  });

  it('a refused verdict still holds for REFUSED_HOLD when a second verdict lands', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA, 'refused', 'voided'), at(100));
    const b = step(a.state, answerOf(keyB), at(200));
    expect(shownSig(tick(b.state, 100 + MIN + 50).state)).toBe('c:AAAA1111');
    expect(shownSig(tick(b.state, 100 + SCAN_TIMING.REFUSED_HOLD - 1).state)).toBe('c:AAAA1111');
    const closed = tick(b.state, 100 + SCAN_TIMING.REFUSED_HOLD);
    expect(shownSig(closed.state)).toBe('c:BBBB2222');
  });

  it('a tap on a refusal shows the waiting verdict', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA, 'refused', 'voided'), at(100));
    const b = step(a.state, answerOf(keyB), at(200));
    const tapped = step(b.state, { type: 'dismiss' }, at(900));
    expect(shownSig(tapped.state)).toBe('c:BBBB2222');
  });

  it('a refused second verdict holds for REFUSED_HOLD from when it shows', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA), at(100));
    const b = step(a.state, answerOf(keyB, 'refused', 'voided'), at(200));
    const shown = tick(b.state, 100 + MIN);
    expect(shown.state.loop).toMatchObject({
      closeAt: at(100 + MIN + SCAN_TIMING.REFUSED_HOLD),
    });
  });

  it('a verdict that closes while the second is in flight hands the slot to it', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA), at(100));
    const closed = tick(a.state, 100 + SCAN_TIMING.OK_HOLD);
    expect(closed.state.loop).toMatchObject({ s: 'checking', key: keyB });
    expect(closed.state.card?.phase).toBe('tucking');
    const b = step(closed.state, answerOf(keyB), at(1500));
    expect(shownSig(b.state)).toBe('c:BBBB2222');
  });
});

describe('no double check-in', () => {
  it('two reads of one code send once', () => {
    const a = step(fixtureState(), readOf('AAAA1111'), at(0));
    const again = step(a.state, readOf('AAAA1111'), at(20));
    expect(hasCmd(again.cmds, 'act')).toBe(false);
    expect(pipeOf(again.state)).toBeNull();
  });

  it('a re-read of the piped code while it is in flight sends nothing', () => {
    const { state } = twoInFlight();
    const again = step(state, readOf('BBBB2222'), at(30));
    expect(hasCmd(again.cmds, 'act')).toBe(false);
    expect(pipeOf(again.state)?.input.sig).toBe('c:BBBB2222');
  });

  it('a re-read of the piped code while the first verdict shows sends nothing', () => {
    const { state, keyA } = twoInFlight();
    const a = step(state, answerOf(keyA), at(100));
    const again = step(a.state, readOf('BBBB2222'), at(400));
    expect(hasCmd(again.cmds, 'act')).toBe(false);
  });
});

describe('the in-flight cap', () => {
  it('a third different code is parked, not sent', () => {
    const { state } = twoInFlight();
    const c = step(state, readOf('CCCC3333'), at(20));
    expect(hasCmd(c.cmds, 'act')).toBe(false);
    expect(c.state.loop).toMatchObject({ s: 'checking', next: { sig: 'c:CCCC3333' } });
    expect(pipeOf(c.state)?.input.sig).toBe('c:BBBB2222');
  });

  it('a read behind a verdict waits for the piped request, then follows its verdict', () => {
    const { state, keyA, keyB } = twoInFlight();
    const a = step(state, answerOf(keyA), at(100));
    const c = step(a.state, readOf('CCCC3333'), at(400));
    expect(hasCmd(c.cmds, 'act')).toBe(false);
    expect(tick(c.state, 100 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT).state.loop.s).toBe('verdict');
    const b = step(c.state, answerOf(keyB), at(600));
    expect(b.state.loop).toMatchObject({
      input: { sig: 'c:BBBB2222' },
      next: { sig: 'c:CCCC3333' },
    });
    const next = tick(b.state, 600 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT);
    expect(hasCmd(next.cmds, 'act')).toBe(true);
  });
});

describe('a failed or timed-out request never blocks the other', () => {
  it('a timed-out first request shows its line, then the second verdict after OK_MIN_DISPLAY', () => {
    const { state, keyB } = twoInFlight();
    const b = step(state, answerOf(keyB), at(100));
    const out = tick(b.state, SCAN_TIMING.LOOKUP_TIMEOUT);
    expect(out.state.loop).toMatchObject({ s: 'verdict', outcome: { reason: 'unconfirmed' } });
    expect(out.state.unsure).toHaveLength(1);
    const second = tick(out.state, SCAN_TIMING.LOOKUP_TIMEOUT + MIN);
    expect(shownSig(second.state)).toBe('c:BBBB2222');
  });

  it('a failed second request shows as unsure in its turn and keeps the retry path', () => {
    const { state, keyA, keyB } = twoInFlight();
    const f = step(state, { type: 'fail', key: keyB, error: 'network' }, at(100));
    const a = step(f.state, answerOf(keyA), at(200));
    const second = tick(a.state, 200 + MIN);
    expect(second.state.loop).toMatchObject({ outcome: { reason: 'unconfirmed' } });
    expect(second.state.unsure.map((u) => u.key)).toEqual([keyB]);
    expect(cmdsOf(second.cmds, 'unsure.keep')).toHaveLength(1);
    const retry = step(
      { ...second.state, loop: { s: 'ready', since: at(1000), hint: 0 } },
      readOf('BBBB2222'),
      at(1500),
    );
    expect(requestKey(retry.cmds)).toBe(keyB);
  });

  it('a second request with no reply times out on its own, behind a refusal', () => {
    const { state, keyA } = twoInFlight();
    const a = step(state, answerOf(keyA, 'refused', 'voided'), at(4000));
    const out = tick(a.state, 10 + SCAN_TIMING.LOOKUP_TIMEOUT);
    expect(shownSig(out.state)).toBe('c:AAAA1111');
    expect(pipeOf(out.state)?.reply).toMatchObject({ type: 'fail', error: 'timeout' });
    const closed = tick(out.state, 4000 + SCAN_TIMING.REFUSED_HOLD);
    expect(closed.state.loop).toMatchObject({
      s: 'verdict',
      input: { sig: 'c:BBBB2222' },
      outcome: { reason: 'unconfirmed' },
    });
    expect(pipeOf(closed.state)).toBeNull();
  });

  it('a revoked scanner clears the second request', () => {
    const { state, keyB } = twoInFlight();
    const r = step(state, { type: 'fail', key: keyB, error: 'revoked' }, at(50));
    expect(r.state.block).toBe('revoked');
    expect(pipeOf(r.state)).toBeNull();
  });
});
