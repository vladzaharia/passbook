import { describe, expect, it } from 'vitest';
import { fixtureCard, fixtureOutcome } from '../machine/fixture-data.test-support.ts';
import {
  canCheckInRow,
  checkInActionOf,
  INITIAL,
  idle,
  landingFocus,
  type OperatorEvent,
  type OperatorState,
  reduceOperator,
  searching,
} from './operator-model.ts';

const play = (...events: OperatorEvent[]): OperatorState => events.reduce(reduceOperator, INITIAL);

describe('operator model', () => {
  it('search replaces the list while the field has text, then gives it back', () => {
    const typed = play({ t: 'query', q: 'mar' });
    expect(searching(typed)).toBe(true);
    const cleared = reduceOperator(typed, { t: 'clear' });
    expect(searching(cleared)).toBe(false);
    expect(cleared.view).toBe('activity');
  });

  it('switching list drops the search and the highlight', () => {
    const s = play(
      { t: 'query', q: 'mar' },
      { t: 'highlight', index: 2 },
      { t: 'view', view: 'problems' },
    );
    expect(s).toMatchObject({ view: 'problems', query: '', highlight: -1 });
  });

  it('the highlight stays inside the results', () => {
    const at = (by: 1 | -1, from: number) =>
      reduceOperator({ ...INITIAL, highlight: from }, { t: 'move', by, count: 3 }).highlight;
    expect(at(1, 0)).toBe(1);
    expect(at(1, 2)).toBe(2);
    expect(at(-1, 0)).toBe(0);
    expect(reduceOperator(INITIAL, { t: 'move', by: 1, count: 0 }).highlight).toBe(-1);
  });

  it('opens one record from any entry, and closes it', () => {
    const opened = play({ t: 'open', ref: { kind: 'pass', passId: 'p1', from: 'problems' } });
    expect(opened.record).toEqual({ kind: 'pass', passId: 'p1', from: 'problems' });
    expect(reduceOperator(opened, { t: 'close' }).record).toBeNull();
  });

  it('the first automatic highlight leaves a record opened from search open', () => {
    const open = reduceOperator(
      { ...INITIAL, query: 'mar' },
      { t: 'open', ref: { kind: 'pass', passId: 'p1', from: 'search' } },
    );
    const s = reduceOperator(open, { t: 'highlight', index: 0 });
    expect(s).toMatchObject({ highlight: 0, record: open.record, front: 'record' });
  });

  it('closing the record keeps the highlight, and the next move starts from it', () => {
    const s = play(
      { t: 'query', q: 'mar' },
      { t: 'highlight', index: 1 },
      { t: 'open', ref: { kind: 'pass', passId: 'p', from: 'search' } },
      { t: 'close' },
    );
    expect(s).toMatchObject({ record: null, highlight: 1, query: 'mar' });
    expect(reduceOperator(s, { t: 'move', by: 1, count: 4 }).highlight).toBe(2);
  });

  it('touch closes with no highlight left to preview', () => {
    const s = play(
      { t: 'query', q: 'mar' },
      { t: 'highlight', index: 1 },
      { t: 'open', ref: { kind: 'pass', passId: 'p', from: 'search' } },
      { t: 'close', resetHighlight: true },
    );
    expect(s).toMatchObject({ record: null, highlight: -1 });
  });

  it('moving to another hit leaves a record opened from search, and keeps one opened elsewhere', () => {
    const fromSearch = play(
      { t: 'query', q: 'mar' },
      { t: 'highlight', index: 0 },
      { t: 'open', ref: { kind: 'pass', passId: 'p', from: 'search' } },
    );
    expect(reduceOperator(fromSearch, { t: 'move', by: 1, count: 3 }).record).toBeNull();
    expect(reduceOperator(fromSearch, { t: 'highlight', index: 0 }).record).not.toBeNull();
    const fromRow = play(
      { t: 'open', ref: { kind: 'pass', passId: 'p', from: 'activity' } },
      { t: 'highlight', index: 2 },
    );
    expect(fromRow.record).not.toBeNull();
  });

  describe('where focus goes when a scan lands', () => {
    it('from idle it goes to the heading', () => {
      expect(idle(INITIAL, false)).toBe(true);
      expect(landingFocus(INITIAL, false)).toBe('heading');
    });
    it('anywhere else the operator keeps their place', () => {
      const open = play({ t: 'open', ref: { kind: 'pass', passId: 'p', from: 'open' } });
      const typing = play({ t: 'query', q: 'mar' });
      expect(landingFocus(open, false)).toBe('stay');
      expect(landingFocus(typing, false)).toBe('stay');
    });
  });
});

describe('checkInActionOf: the one-tap check-in', () => {
  const checkIn = (over: object = {}) => ({
    id: 'in',
    label: 'Check in',
    kind: 'check_in' as const,
    available: true,
    lock: null,
    reason: null,
    amount: null,
    confirm: false,
    confirmAbove: null,
    cooldownRemainingMs: null,
    armable: null,
    rewardLabel: null,
    ...over,
  });
  const outcome = (card: object = {}, action: object = {}) =>
    fixtureOutcome('ready', 'choose', {
      card: fixtureCard({ actions: [checkIn(action)] as never, ...card }),
    });

  it('runs a single pass whose check in is open', () => {
    expect(checkInActionOf(outcome())).toBe('in');
  });
  it('opens when check in is locked or unavailable', () => {
    expect(checkInActionOf(outcome({}, { lock: 'approval' }))).toBeNull();
    expect(checkInActionOf(outcome({}, { available: false }))).toBeNull();
  });
  it('opens when they are already in', () => {
    expect(checkInActionOf(outcome({ door: { state: 'in' } }))).toBeNull();
  });
  it('opens a family or bundle of more than one person', () => {
    const bundle = { size: 3, checkedIn: 0, members: [] };
    expect(checkInActionOf(outcome({ bundle: bundle as never }))).toBeNull();
  });
  it('opens when the pass is not active or the answer is not a card', () => {
    expect(checkInActionOf(outcome({ status: 'voided' }))).toBeNull();
    expect(checkInActionOf(fixtureOutcome('refused', 'not_found'))).toBeNull();
  });
});

describe('canCheckInRow', () => {
  it('is an active pass that is not already in', () => {
    expect(canCheckInRow({ status: 'active', doorState: 'out' })).toBe(true);
    expect(canCheckInRow({ status: 'active' })).toBe(true);
    expect(canCheckInRow({ status: 'active', doorState: 'in' })).toBe(false);
    expect(canCheckInRow({ status: 'revoked' })).toBe(false);
  });
});

describe('which pane is in front (compact)', () => {
  const ref = { kind: 'pass', passId: 'p1', from: 'activity' } as const;

  it('opening brings the record to the front; closing gives the list back', () => {
    expect(INITIAL.front).toBe('list');
    const opened = play({ t: 'open', ref });
    expect(opened.front).toBe('record');
    expect(reduceOperator(opened, { t: 'close' }).front).toBe('list');
  });

  it('typing puts the list in front, and emptying the field brings the person back', () => {
    const typed = play({ t: 'open', ref }, { t: 'query', q: 'mar' });
    expect(typed.front).toBe('list');
    expect(typed.record).toEqual(ref);
    expect(reduceOperator(typed, { t: 'query', q: '' }).front).toBe('record');
    expect(reduceOperator(typed, { t: 'clear' }).front).toBe('record');
    expect(play({ t: 'query', q: 'mar' }, { t: 'clear' }).front).toBe('list');
  });

  it('switching lists puts the list in front', () => {
    const s = play({ t: 'open', ref }, { t: 'view', view: 'problems' });
    expect(s.front).toBe('list');
  });

  it('a live scan lands the person in front and keeps the query and highlight', () => {
    const s = play({ t: 'query', q: 'mar' }, { t: 'highlight', index: 1 }, { t: 'landed' });
    expect(s).toMatchObject({ front: 'record', landed: true, record: null, query: 'mar' });
    expect(s.highlight).toBe(1);
  });

  it('a landed person stays in front when the field empties, and goes on close', () => {
    const s = play({ t: 'landed' }, { t: 'query', q: 'a' }, { t: 'query', q: '' });
    expect(s.front).toBe('record');
    const closed = reduceOperator(s, { t: 'close' });
    expect(closed).toMatchObject({ front: 'list', landed: false });
  });

  it('opening a record clears the landed flag', () => {
    expect(play({ t: 'landed' }, { t: 'open', ref }).landed).toBe(false);
  });

  it('a live result that ends without a close gives the list back for good', () => {
    const ended = play({ t: 'landed' }, { t: 'ended' });
    expect(ended).toMatchObject({ front: 'list', landed: false });
    const typed = reduceOperator(ended, { t: 'query', q: 'a' });
    expect(reduceOperator(typed, { t: 'query', q: '' }).front).toBe('list');
    const opened = play({ t: 'open', ref });
    expect(reduceOperator(opened, { t: 'ended' })).toBe(opened);
  });
});
