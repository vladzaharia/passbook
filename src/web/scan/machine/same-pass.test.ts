import { beforeEach, describe, expect, it } from 'vitest';
import { SAME_PASS_MS } from '../timing.ts';
import { fixtureCard, fixtureOutcome, fixtureState, states } from './fixtures.test-support.ts';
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
import type { ScanOutcome, ScanState } from './types.ts';

beforeEach(resetIds);

const PASS = fixtureCard().passId;
const withIdent = <T extends object>(state: T, ident: PassIdent) =>
  ({ ...state, ident }) as unknown as ScanState;
const identOf = (state: ScanState) => (state as { ident?: PassIdent }).ident;
const withCard = (kind: ScanOutcome['kind'] = 'ok'): Partial<ScanOutcome> => ({
  card: fixtureCard(),
  kind,
});
const tag = (uid: string, ms: number) =>
  readOf(uid, { method: 'nfc', sig: `t:${uid}`, tag: { source: 'builtin' } } as never, ms);

/** A camera read of `code` that resolved to PASS at 100 ms: the first input's verdict is up. */
function firstRead(code = 'AAAA1111', ident?: PassIdent) {
  const start = step(ident ? withIdent(fixtureState(), ident) : fixtureState(), readOf(code));
  const done = step(start.state, answerOf(requestKey(start.cmds), 'ok', null, withCard()), at(100));
  return done.state;
}

describe('two inputs, one pass (INPUTS 3.2)', () => {
  it('a tag whose signature is known to be the same pass is dropped with nothing at all', () => {
    const known: PassIdent = { alias: [['t:04AA', PASS]], seen: [] };
    const shown = firstRead('AAAA1111', known);
    const r = step(shown, tag('04AA', 300), at(300));
    expect(r.state).toBe(shown);
    expect(r.cmds).toEqual([]);
  });

  it('a lookup read of the pass is dropped without a chip', () => {
    const shown = firstRead();
    const r = step(shown, readOf('', { method: 'manual', sig: `p:${PASS}` }, 300), at(300));
    expect(r.state).toBe(shown);
    expect(r.cmds).toEqual([]);
  });

  it('an unknown tag is checked, and its answer for the same pass leaves the verdict exactly as it was', () => {
    const shown = firstRead();
    const started = step(shown, tag('04BB', 300), at(300));
    expect(hasCmd(started.cmds, 'act')).toBe(true);
    const r = step(
      started.state,
      answerOf(requestKey(started.cmds), 'ok', null, withCard()),
      at(400),
    );
    expect(r.state.loop).toEqual(shown.loop);
    expect(r.state.card).toEqual(shown.card);
    expect(r.state.ignore).toEqual(shown.ignore);
    expect(r.state.recent).toEqual(shown.recent);
    for (const c of ['sound', 'announce', 'card.tuck', 'card.rise'] as const)
      expect(hasCmd(r.cmds, c)).toBe(false);
    expect(identOf(r.state)?.alias).toContainEqual(['t:04BB', PASS]);
  });

  it('an unknown tag of another pass swaps the card as before', () => {
    const shown = firstRead();
    const started = step(shown, tag('04EE', 300), at(300));
    const other = fixtureCard({ passId: 'other-pass' });
    const r = step(
      started.state,
      answerOf(requestKey(started.cmds), 'ok', null, { card: other }),
      at(400),
    );
    expect(r.state.loop.s).toBe('verdict');
    expect(hasCmd(r.cmds, 'sound')).toBe(true);
    expect(r.state.recent).toHaveLength(2);
  });

  it('after the window the same pass is a new scan', () => {
    const known: PassIdent = { alias: [['t:04AA', PASS]], seen: [] };
    const shown = firstRead('AAAA1111', known);
    const r = step(shown, tag('04AA', SAME_PASS_MS + 100), at(SAME_PASS_MS + 100));
    expect(r.state.loop.s).toBe('checking');
    expect(hasCmd(r.cmds, 'act')).toBe(true);
  });

  it('a tag of another pass is a new scan', () => {
    const known: PassIdent = { alias: [['t:04CC', 'other-pass']], seen: [] };
    const shown = firstRead('AAAA1111', known);
    const r = step(shown, tag('04CC', 300), at(300));
    expect(r.state.loop.s).toBe('checking');
    expect(cmdsOf(r.cmds, 'act')).toHaveLength(1);
  });

  it('the keyboard-mode reader dedupes like a tag', () => {
    const known: PassIdent = { alias: [['t:04AA', PASS]], seen: [] };
    const shown = firstRead('AAAA1111', known);
    const kb = readOf(
      '04AA',
      { method: 'nfc', sig: 't:04AA', tag: { source: 'keyboard' } } as never,
      300,
    );
    expect(step(shown, kb, at(300)).state).toBe(shown);
  });

  it('a held verdict does not park a second input of the same pass behind it', () => {
    const start = step(states.ready(), readOf('AAAA1111'));
    const open = step(start.state, tag('04AA', 50), at(50));
    expect(open.state.loop).toMatchObject({ s: 'checking', next: expect.anything() });
    const known = withIdent(start.state, {
      alias: [
        ['t:04AA', PASS],
        ['c:AAAA1111', PASS],
      ],
      seen: [],
    });
    const idle = step(known, tag('04AA', 50), at(50));
    expect(idle.state.loop).toMatchObject({ s: 'checking', next: null });
  });
});

describe('camera and tag, one resolving offline and one online (INPUTS 11)', () => {
  it('each read sends at most one request, and a known pair never sends a second', () => {
    const offline = step(
      fixtureState({ online: false, offline: { mode: 'list', listAt: null, syncing: false } }),
      readOf('AAAA1111'),
    );
    const [decide] = cmdsOf(offline.cmds, 'offline.decide');
    if (decide?.c !== 'offline.decide') throw new Error('no offline.decide');
    expect(cmdsOf(offline.cmds, 'offline.decide')).toHaveLength(1);
    const queued = step(
      offline.state,
      {
        type: 'offline',
        key: decide.key,
        outcome: fixtureOutcome('queued', 'saved_offline', { local: true }),
      },
      at(100),
    );
    expect(identOf(queued.state)).toBeUndefined();
    const known: PassIdent = {
      alias: [
        ['t:04AA', PASS],
        ['c:AAAA1111', PASS],
      ],
      seen: [{ passId: PASS, sig: 'c:AAAA1111', at: at(0) }],
    };
    const again = step(withIdent(queued.state, known), tag('04AA', 300), at(300));
    expect(again.cmds).toEqual([]);
  });

  it('the online verdict of a pass the offline read could not name is shown once, not twice', () => {
    const shown = firstRead();
    const started = step(shown, tag('04DD', 300), at(300));
    const answered = step(
      started.state,
      answerOf(requestKey(started.cmds), 'ok', null, fixtureOutcome('ok', null, withCard())),
      at(400),
    );
    expect(cmdsOf(answered.cmds, 'sound')).toHaveLength(0);
  });
});
