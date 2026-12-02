import { beforeEach, describe, expect, it, vi } from 'vitest';

const mode = vi.hoisted(() => ({ on: false }));
vi.mock('../camera/single-read.ts', () => ({
  get CODE128_SINGLE_READ() {
    return mode.on;
  },
  UNKNOWN_CONFIRM_WINDOW: 600,
}));

import { nextDeadline } from './deadlines.ts';
import { states } from './fixtures.test-support.ts';
import { answerOf, at, cmdsOf, readOf, requestKey, resetIds, step } from './reduce.test-support.ts';

beforeEach(() => {
  resetIds();
  mode.on = false;
});

const code128 = { format: 'code128' as const };
function unknown(over: Parameters<typeof readOf>[1] = code128) {
  const started = step(states.ready(), readOf('ABC', over), at(0));
  const key = requestKey(started.cmds);
  return step(started.state, answerOf(key, 'refused', 'not_found'), at(100));
}

describe('single-read Code 128 unknown code', () => {
  it('flag on: holds red, keeps scanning, and a confirming read paints it', () => {
    mode.on = true;
    const held = unknown();
    expect(held.state.loop.s).toBe('ready');
    expect(cmdsOf(held.cmds, 'beat')).toHaveLength(0);
    const confirmed = step(held.state, readOf('ABC', code128), at(300));
    expect(confirmed.state.loop).toMatchObject({ s: 'verdict' });
    expect(confirmed.state.loop.s === 'verdict' && confirmed.state.loop.outcome.reason).toBe(
      'not_found',
    );
    expect((confirmed.state as { unknownWait?: unknown }).unknownWait).toBeNull();
  });
  it('flag on: a different code is handled normally and drops the held one', () => {
    mode.on = true;
    const held = unknown();
    const next = step(held.state, readOf('OTHER', code128), at(300));
    expect(next.state.loop.s).toBe('checking');
    expect((next.state as { unknownWait?: unknown }).unknownWait).toBeNull();
  });
  it('flag on: nothing within the window shows the unknown result on the tick', () => {
    mode.on = true;
    const held = unknown();
    expect(nextDeadline(held.state, at(100))).toBe(at(100) + 600);
    const early = step(held.state, { type: 'tick' }, at(600));
    expect(early.state.loop.s).toBe('ready');
    const late = step(held.state, { type: 'tick' }, at(700));
    expect(late.state.loop).toMatchObject({ s: 'verdict', outcome: { reason: 'not_found' } });
  });
  it('flag on: other symbologies and outcomes are unchanged', () => {
    mode.on = true;
    expect(unknown({ format: 'qr' }).state.loop.s).toBe('verdict');
    const started = step(states.ready(), readOf('ABC', code128), at(0));
    const ok = step(started.state, answerOf(requestKey(started.cmds), 'ok'), at(100));
    expect(ok.state.loop.s).toBe('verdict');
  });
  it('flag on: with a second request in flight, red shows at once, in read order', () => {
    mode.on = true;
    const a = step(states.ready(), readOf('ABC', code128), at(0));
    const b = step(a.state, readOf('OTHER', code128), at(10));
    expect((b.state as { pipe?: unknown }).pipe).toBeTruthy();
    const r = step(b.state, answerOf(requestKey(a.cmds), 'refused', 'not_found'), at(100));
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { reason: 'not_found' } });
    expect((r.state as { unknownWait?: unknown }).unknownWait).toBeUndefined();
  });
  it('flag off: unchanged, red at once', () => {
    const r = unknown();
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { reason: 'not_found' } });
    expect((r.state as { unknownWait?: unknown }).unknownWait).toBeUndefined();
  });
});
