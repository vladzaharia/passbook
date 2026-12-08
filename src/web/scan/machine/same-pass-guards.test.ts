import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureCard, fixtureOutcome, fixtureState, states } from './fixtures.test-support.ts';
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
import type { PassIdent } from './same-pass.ts';
import type { ScanEvent, ScanState } from './types.ts';

beforeEach(resetIds);

const PASS = fixtureCard().passId;
const withIdent = (state: ScanState, ident: PassIdent) =>
  ({ ...state, ident }) as unknown as ScanState;
const holdOf = (state: ScanState) => (state as MachineState).verdictHold;
const tag = (uid: string, ms: number) =>
  readOf(uid, { method: 'nfc', sig: `t:${uid}`, tag: { source: 'builtin' } } as never, ms);
const both: PassIdent = {
  alias: [
    ['t:04AA', PASS],
    ['c:AAAA1111', PASS],
  ],
  seen: [],
};
const card = { card: fixtureCard() };
const tick = (state: ScanState, ms: number) => step(state, { type: 'tick' }, at(ms));

describe('a parked read of the pass being checked (INPUTS 3.2 step 3)', () => {
  it('a tag parked behind the check, answered as the same pass, sends one act in all', () => {
    const qr = step(fixtureState(), readOf('AAAA1111'));
    const parked = step(qr.state, tag('04AA', 50), at(50));
    expect(parked.state.loop).toMatchObject({ s: 'checking', next: { sig: 't:04AA' } });
    let state = step(parked.state, answerOf(requestKey(qr.cmds), 'ok', null, card), at(100)).state;
    let acts = 0;
    let answered = false;
    for (let ms = 200; ms <= 6000; ms += 100) {
      const r = tick(state, ms);
      state = r.state;
      const sent = cmdsOf(r.cmds, 'act');
      acts += sent.length;
      if (sent.length && !answered) {
        answered = true;
        state = step(state, answerOf(requestKey(r.cmds), 'ok', null, card), at(ms + 10)).state;
      }
    }
    expect(acts).toBe(1);
    expect(state.loop.s).toBe('ready');
    expect(holdOf(state)).toBeUndefined();
  });

  it('a tag whose pass is already known is dropped from the queue without a request', () => {
    const qr = step(withIdent(fixtureState(), both), readOf('AAAA1111'));
    const parked = step(qr.state, tag('04AA', 50), at(50));
    const verdict = step(parked.state, answerOf(requestKey(qr.cmds), 'ok', null, card), at(100));
    expect(verdict.state.loop).toMatchObject({ s: 'verdict', next: null });
    expect(hasCmd(tick(verdict.state, 1000).cmds, 'act')).toBe(false);
  });
});

describe('a first read that did not win suppresses nothing', () => {
  const failed = () => {
    const qr = step(withIdent(fixtureState(), both), readOf('AAAA1111'));
    const key = requestKey(qr.cmds);
    return step(qr.state, { type: 'fail', key, error: 'server' } as ScanEvent, at(100)).state;
  };

  it('a tag answered ok after the first read errored is shown', () => {
    const shown = failed();
    const started = step(shown, tag('04BB', 300), at(300));
    const r = step(started.state, answerOf(requestKey(started.cmds), 'ok', null, card), at(400));
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { kind: 'ok' } });
    expect(hasCmd(r.cmds, 'sound')).toBe(true);
  });

  it('a re-tap soon after the failure is checked, not dropped', () => {
    const r = step(failed(), tag('04AA', 400), at(400));
    expect(r.state.loop.s).toBe('checking');
    expect(cmdsOf(r.cmds, 'act')).toHaveLength(1);
  });

  it('an ok after a refusal of the first read is shown', () => {
    const first = step(fixtureState(), readOf('AAAA1111'));
    const refused = step(
      first.state,
      answerOf(requestKey(first.cmds), 'refused', 'expired', card),
      at(100),
    );
    // The refusal holds the screen: the tag waits behind it, then is checked on its own.
    let state = step(refused.state, tag('04BB', 300), at(300)).state;
    for (let ms = 400; ms <= 8000; ms += 100) {
      const r = tick(state, ms);
      state = r.state;
      if (hasCmd(r.cmds, 'act')) {
        state = step(state, answerOf(requestKey(r.cmds), 'ok', null, card), at(ms + 10)).state;
        break;
      }
    }
    expect(state.loop).toMatchObject({ s: 'verdict', outcome: { kind: 'ok' } });
  });
});

describe('the card that was up comes back whole', () => {
  it('a desk member card is kept when an unknown tag turns out to be the same pass', () => {
    const d = step(fixtureState({ posture: 'desk' }), readOf('AAAA1111'));
    const member = step(
      d.state,
      { type: 'answer', key: requestKey(d.cmds), outcome: fixtureOutcome('ready') },
      at(100),
    );
    expect(holdOf(member.state)).toBeUndefined();
    const started = step(member.state, tag('04BB', 300), at(300));
    expect(started.state.loop.s).toBe('checking');
    const r = step(
      started.state,
      { type: 'answer', key: requestKey(started.cmds), outcome: fixtureOutcome('ready') },
      at(400),
    );
    expect(r.state.loop).toEqual(member.state.loop);
    expect(r.state.card).toEqual(member.state.card);
    expect(hasCmd(r.cmds, 'card.swap')).toBe(false);
    expect(hasCmd(r.cmds, 'announce')).toBe(false);
    expect((r.state as { ident?: PassIdent }).ident?.alias).toContainEqual(['t:04BB', PASS]);
  });

  it('the overlay and the buddy beat of the held verdict are restored', () => {
    const first = step(fixtureState(), readOf('AAAA1111'));
    const done = step(first.state, answerOf(requestKey(first.cmds), 'ok', null, card), at(100));
    const beat = cmdsOf(done.cmds, 'beat');
    expect(beat).toHaveLength(1);
    const lookup = { ...done.state, overlay: 'lookup' } as ScanState;
    const started = step(lookup, tag('04BB', 300), at(300));
    expect(started.state.overlay).toBeNull();
    const r = step(started.state, answerOf(requestKey(started.cmds), 'ok', null, card), at(400));
    expect(r.state.overlay).toBe('lookup');
    expect(cmdsOf(r.cmds, 'beat')).toEqual(beat);
  });

  it('the hold is gone once the check ends either way', () => {
    const first = step(states.ready(), readOf('AAAA1111'));
    const done = step(first.state, answerOf(requestKey(first.cmds), 'ok', null, card), at(100));
    const started = step(done.state, tag('04BB', 300), at(300));
    expect(holdOf(started.state)).toBeDefined();
    const other = { card: fixtureCard({ passId: 'other-pass' }) };
    const swapped = step(
      started.state,
      answerOf(requestKey(started.cmds), 'ok', null, other),
      at(400),
    );
    expect(holdOf(swapped.state)).toBeUndefined();
    const restored = step(
      started.state,
      answerOf(requestKey(started.cmds), 'ok', null, card),
      at(400),
    );
    expect(holdOf(restored.state)).toBeUndefined();
  });
});
