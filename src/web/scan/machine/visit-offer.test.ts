import { beforeEach, expect, it } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';
import { fixtureCard, states } from './fixtures.test-support.ts';
import { answerOf, at, readOf, requestKey, resetIds, step } from './reduce.test-support.ts';
import type { ScanOutcome } from './types.ts';

beforeEach(resetIds);

const open = { type: 'offer.open', scanId: 'first' } as const;

function arrival(over: Partial<ScanOutcome> = {}, desk = false) {
  const reading = step(states.ready(), readOf('AAAA1111'));
  const response = answerOf(requestKey(reading.cmds), 'ok', null, {
    scanId: open.scanId,
    at: at(0),
    action: { id: 'check_in', kind: 'check_in', label: 'Check in' },
    receiptOffer: true,
    receiptLocator: 'a'.repeat(32),
    ...(desk ? { card: fixtureCard() } : {}),
    ...over,
  });
  return step({ ...reading.state, posture: desk ? 'desk' : 'door' }, response, at(100)).state;
}

it('waits four seconds for an offer, then at most fifteen from the visit after a tap', () => {
  const initial = arrival();
  expect(initial.loop).toMatchObject({ s: 'verdict', closeAt: at(4100) });
  const shown = step(initial, open, at(4000));
  expect(shown.cmds).toEqual([]);
  expect(shown.state.loop).toMatchObject({ closeAt: at(15000) });
  const again = step(shown.state, open, at(14500));
  expect(again.state.loop).toEqual(shown.state.loop);
  expect(step(again.state, { type: 'tick' }, at(15000)).state.loop.s).toBe('ready');
});

it('holds desk details on request, preserving the original settle operation', () => {
  const desk = arrival(
    { optionalView: true, receiptOffer: undefined, receiptLocator: undefined },
    true,
  );
  expect(desk.loop).toMatchObject({ s: 'verdict', closeAt: null, settleAt: at(4100) });
  const held = step(desk, open, at(3000));
  expect(held.state.loop).toMatchObject({ closeAt: null, settleAt: at(15000) });
  expect(step(held.state, { type: 'tick' }, at(15000)).state.loop.s).toBe('member');
});

it('a different read replaces the QR at the normal speed without a second act on the first guest', () => {
  const held = step(arrival(), open, at(175)).state;
  const ms = 100 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT;
  const next = step(held, readOf('BBBB2222', {}, ms), at(ms));
  expect(next.state.loop).toMatchObject({ s: 'checking', input: { code: 'BBBB2222' } });
  expect(next.state.recent).toHaveLength(1);
  expect(next.state.recent[0]?.outcome).not.toHaveProperty('receiptLocator');
});

it('ignores stale, wrong-visit, offline and blocked actions', () => {
  const state = arrival();
  expect(step(state, open, at(4100)).state.loop).toEqual(state.loop);
  expect(step(state, { ...open, scanId: 'other' }, at(2000)).state.loop).toEqual(state.loop);
  expect(step({ ...state, online: false }, open, at(1000)).state.loop).toEqual(state.loop);
  expect(step({ ...state, overlay: 'settings' }, open, at(1000)).state.loop).toEqual(state.loop);
});

it('keeps plain, malformed, replayed and local successes on the ordinary timer', () => {
  for (const over of [
    { receiptOffer: undefined, receiptLocator: undefined },
    { receiptLocator: 'bad' },
    { replay: true },
    { local: true },
  ]) {
    const state = arrival(over);
    expect(state.loop).toMatchObject({ closeAt: at(100 + SCAN_TIMING.OK_HOLD) });
    expect(step(state, open, at(200)).state.loop).toEqual(state.loop);
  }
});

it('a late bundle cannot shorten the QR or put it in Recent', () => {
  const state = step(arrival({ inBundle: true }), open, at(200)).state;
  const next = step(
    state,
    {
      type: 'bundle',
      scanId: open.scanId,
      bundle: { id: 'b', name: 'Team', size: 2, checkedIn: 2 },
    },
    at(600),
  ).state;
  expect(next.loop).toMatchObject({ closeAt: at(15000) });
  expect(next.recent[0]?.outcome).not.toHaveProperty('receiptLocator');
});
