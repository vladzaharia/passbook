import { beforeEach, describe, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';
import { fixtureInput, fixtureOutcome, fixtureState } from './fixtures.test-support.ts';
import type { MachineState } from './internal.ts';
import {
  answerOf,
  at,
  cmdsOf,
  FIXTURE_NOW,
  readOf,
  requestKey,
  resetIds,
  step,
} from './reduce.test-support.ts';
import { reduce } from './reduce.ts';
import type { Cmd, ScanEvent, ScanState } from './types.ts';

beforeEach(resetIds);

const pipeOf = (s: ScanState) => (s as MachineState).pipe ?? null;
const sigOf = (s: ScanState) => ('input' in s.loop ? s.loop.input.sig : s.loop.s);
const tick = (s: ScanState, ms: number) => step(s, { type: 'tick' }, at(ms));
const MIN = SCAN_TIMING.OK_MIN_DISPLAY;

function two() {
  const a = step(fixtureState(), readOf('AAAA1111'), at(0));
  const b = step(a.state, readOf('BBBB2222'), at(10));
  return { state: b.state, keyA: requestKey(a.cmds), keyB: requestKey(b.cmds) };
}

describe('an untimed red hold', () => {
  it('a desk refusal is replaced by a different code from +350, not +150', () => {
    const desk = fixtureState({
      posture: 'desk',
      prefs: { ...fixtureState().prefs, holdResults: true },
    });
    const a = step(desk, readOf('AAAA1111'), at(0));
    const v = step(a.state, answerOf(requestKey(a.cmds), 'refused', 'voided'), at(100));
    expect(v.state.loop).toMatchObject({ s: 'verdict', closeAt: null });
    const early = step(v.state, readOf('BBBB2222'), at(100 + 151));
    expect(cmdsOf(early.cmds, 'act')).toHaveLength(0);
    expect(sigOf(early.state)).toBe('c:AAAA1111');
    const late = step(v.state, readOf('CCCC3333'), at(100 + SCAN_TIMING.NEXT_SCAN_AFTER_RED + 1));
    expect(sigOf(late.state)).toBe('c:CCCC3333');
  });
});

describe('a pipe through other events', () => {
  it('undo of the first verdict uses its own key and leaves the second in order', () => {
    const { state, keyA, keyB } = two();
    const v = step(
      state,
      answerOf(keyA, 'ok', null, { scanId: 'scan-a', undoUntil: at(60_000) }),
      at(100),
    );
    const u = step(v.state, { type: 'undo', scanId: 'scan-a' }, at(200));
    const undoKeys = cmdsOf(u.cmds, 'undo').map((c) => ('key' in c ? c.key : ''));
    for (const k of undoKeys) expect([keyA, keyB]).not.toContain(k);
    const b = step(u.state, answerOf(keyB), at(300));
    expect(pipeOf(b.state) !== null || sigOf(b.state) === 'c:BBBB2222').toBe(true);
    const later = tick(b.state, 300 + MIN + 10);
    expect(pipeOf(later.state)).toBeNull();
  });

  it('a posture change keeps the order and clears the pipe', () => {
    const { state, keyA, keyB } = two();
    const desk: ScanState = { ...state, posture: 'desk' };
    const a = step(desk, answerOf(keyA), at(100));
    const b = step(a.state, answerOf(keyB), at(100 + MIN));
    const shown = tick(b.state, 100 + MIN);
    expect(sigOf(a.state)).toBe('c:AAAA1111');
    expect(['c:BBBB2222', 'member', 'verdict']).toContain(sigOf(shown.state));
    expect(pipeOf(shown.state)).toBeNull();
  });

  it.each(['signed_out', 'suspended', 'staff_required'] as const)('%s clears the pipe', (error) => {
    const { state, keyB } = two();
    const r = step(state, { type: 'fail', key: keyB, error }, at(50));
    expect(pipeOf(r.state)).toBeNull();
    expect(r.state.block).not.toBeNull();
  });

  it('going offline with a request in flight still shows both replies in order', () => {
    const { state, keyA, keyB } = two();
    const off = step(state, { type: 'online', online: false }, at(50));
    const a = step(off.state, answerOf(keyA), at(100));
    const b = step(a.state, answerOf(keyB), at(150));
    expect(sigOf(b.state)).toBe('c:AAAA1111');
    expect(sigOf(tick(b.state, 100 + MIN).state)).toBe('c:BBBB2222');
  });

  it.each(['reply-first', 'tick-first'] as const)(
    'a pipe reply as the first request times out (%s) keeps order',
    (order) => {
      const { state, keyB } = two();
      const t = SCAN_TIMING.LOOKUP_TIMEOUT;
      const reply = answerOf(keyB);
      const first = order === 'reply-first' ? step(state, reply, at(t)) : tick(state, t);
      const second =
        order === 'reply-first' ? tick(first.state, t) : step(first.state, reply, at(t));
      expect(sigOf(second.state)).toBe('c:AAAA1111');
      expect(second.state.loop).toMatchObject({ outcome: { reason: 'unconfirmed' } });
      const next = tick(second.state, t + MIN);
      expect(sigOf(next.state)).toBe('c:BBBB2222');
      expect(pipeOf(next.state)).toBeNull();
    },
  );
});

/** mulberry32: a seeded generator, no dependency. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CODES = ['A1', 'B2', 'C3', 'D4', 'E5'];

function run(seed: number) {
  const next = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  let n = 0;
  const id = () => `id-${seed}-${++n}`;
  let state: ScanState = fixtureState();
  let now = FIXTURE_NOW;
  const pending = new Map<string, string>();
  const order = new Map<string, number>();
  let lastShown = -1;
  let shownId = '';
  for (let i = 0; i < 70; i++) {
    now += Math.floor(next() * 500);
    const r = next();
    let event: ScanEvent;
    const keys = [...pending.keys()];
    if (r < 0.4 || (keys.length === 0 && r < 0.8)) {
      const code = pick(CODES);
      event = { type: 'read', input: fixtureInput({ code, sig: `c:${code}`, id: id(), at: now }) };
    } else if (r < 0.65 && keys.length) {
      const key = pick(keys);
      event = {
        type: 'answer',
        key,
        outcome: fixtureOutcome(pick(['ok', 'ok', 'refused', 'heads_up'] as const), null),
      };
      pending.delete(key);
    } else if (r < 0.72 && keys.length) {
      const key = pick(keys);
      event = { type: 'fail', key, error: pick(['timeout', 'network'] as const) };
      pending.delete(key);
    } else if (r < 0.77) {
      event = { type: 'dismiss' };
    } else {
      now += pick([0, 150, 400, 1300, 3100, 11_000]);
      event = { type: 'tick' };
    }
    const res = reduce(state, event, { now, id });
    for (const c of res.cmds as Cmd[]) {
      if (c.c !== 'act') continue;
      const sig = c.input.sig;
      for (const [k, s] of pending)
        if (s === sig && k !== c.key)
          throw new Error(`double check-in of ${sig} (seed ${seed}, step ${i})`);
      pending.set(c.key, sig);
      order.set(c.input.id, order.size);
    }
    state = res.state;
    const l = state.loop;
    if (l.s === 'verdict' && l.input.id !== shownId) {
      shownId = l.input.id;
      const idx = order.get(shownId);
      if (idx === undefined) continue;
      if (idx < lastShown) throw new Error(`out of read order (seed ${seed}, step ${i})`);
      lastShown = idx;
    }
  }
}

describe('read order', () => {
  it('holds over 400 seeded interleavings of reads, replies, failures and ticks', () => {
    for (let seed = 1; seed <= 400; seed++) run(seed);
    expect(true).toBe(true);
  }, 60_000);
});
