import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureInput, fixtureState } from './fixtures.test-support.ts';
import type { IdentifyEvent, IdentifyResult } from './identify-state.ts';
import type { MachineState } from './internal.ts';
import { cmdsOf, hasCmd, readOf, resetIds, step } from './reduce.test-support.ts';
import type { ScanState } from './types.ts';

beforeEach(resetIds);

const ACCESS = { allowed: true, start: 'check_in' } as const;
const RESULT = {
  id: 'idn-1',
  at: 0,
  outcome: 'identified',
  record: { passes: [{ passId: 'P1', actions: [{ allowed: true }] }] },
} as unknown as IdentifyResult;

const ev = (e: IdentifyEvent) => e as never;
const look = (s: ScanState = fixtureState()) =>
  step(
    step(s, ev({ type: 'identify.access', access: ACCESS, stored: null })).state,
    ev({
      type: 'identify.mode',
      mode: 'identify',
    }),
  ).state;
const idOf = (s: ScanState) => (s as MachineState).identify;

/** A read in Look up that the server answered with `RESULT`. */
function opened() {
  const read = step(look(), readOf('AAAA1111'));
  const cmd = cmdsOf(read.cmds, 'identify' as never)[0] as unknown as { key: string };
  const done = step(read.state, ev({ type: 'identified', key: cmd.key, result: RESULT }));
  return { read, done };
}

describe('Look up mode', () => {
  it('a scan in identify asks identify and never acts', () => {
    const { read } = opened();
    expect(hasCmd(read.cmds, 'identify' as never)).toBe(true);
    expect(hasCmd(read.cmds, 'act')).toBe(false);
    expect(hasCmd(read.cmds, 'resolve')).toBe(false);
    expect(read.state.loop.s).toBe('ready');
  });

  it('is off until the session allows it', () => {
    const s = step(fixtureState(), ev({ type: 'identify.mode', mode: 'identify' })).state;
    expect(idOf(s)?.mode ?? 'check_in').toBe('check_in');
  });

  it('switching mode closes the open result', () => {
    const { done } = opened();
    expect(idOf(done.state)?.view?.s).toBe('record');
    const back = step(done.state, ev({ type: 'identify.mode', mode: 'check_in' }));
    expect(idOf(back.state)).toMatchObject({ mode: 'check_in', view: null });
    expect(cmdsOf(back.cmds, 'identify.persist' as never)).toHaveLength(1);
  });

  it('a block (sign-out) resets the mode to its start', () => {
    const { done } = opened();
    const out = step(done.state, { type: 'fail', key: 'x', error: 'revoked' } as never);
    expect(idOf(out.state)).toMatchObject({ mode: 'check_in', view: null });
    expect(cmdsOf(out.cmds, 'identify.persist' as never)).toEqual([
      { c: 'identify.persist', mode: null },
    ]);
  });

  it('an explicit reset returns to the start', () => {
    const out = step(look(), ev({ type: 'identify.reset' }));
    expect(idOf(out.state)?.mode).toBe('check_in');
  });

  it('revoked permission drops back to check-in', () => {
    const out = step(look(), ev({ type: 'identify.access', access: null, stored: null }));
    expect(idOf(out.state)).toMatchObject({ mode: 'check_in', dropped: true });
  });

  it('a remembered mode wins over the start', () => {
    const s = step(
      fixtureState(),
      ev({ type: 'identify.access', access: ACCESS, stored: 'identify' }),
    );
    expect(idOf(s.state)?.mode).toBe('identify');
  });

  it('a late answer for a closed read is ignored', () => {
    const { read } = opened();
    const closed = step(read.state, ev({ type: 'identify.close' }));
    const late = step(closed.state, ev({ type: 'identified', key: 'old', result: RESULT }));
    expect(idOf(late.state)?.view).toBeNull();
  });

  it('works from typed code and search alone, with no camera', () => {
    const s = look(fixtureState({ camera: 'off' }));
    const typed = step(s, {
      type: 'read',
      input: fixtureInput({
        method: 'manual',
        code: 'ABCD2345',
        sig: 'c:ABCD2345',
        camera: undefined,
      } as never),
    });
    expect(hasCmd(typed.cmds, 'identify' as never)).toBe(true);
    const picked = step(s, {
      type: 'read',
      input: fixtureInput({ method: 'manual', code: undefined, passId: 'P1', sig: 'p:P1' }),
    });
    expect(cmdsOf(picked.cmds, 'identify' as never)[0]).toMatchObject({ via: 'lookup' });
  });
});

describe('Look up offline', () => {
  const offlineLook = (s: ScanState) => step(s, { type: 'online', online: false } as never).state;

  it('asks the list for status only', () => {
    const base = { ...look(), offline: { mode: 'list', listAt: 1, syncing: false } } as ScanState;
    const s = offlineLook(base);
    const read = step(s, readOf('AAAA1111'));
    expect(hasCmd(read.cmds, 'identify.look' as never)).toBe(true);
    expect(hasCmd(read.cmds, 'identify' as never)).toBe(false);
    const key = (cmdsOf(read.cmds, 'identify.look' as never)[0] as unknown as { key: string }).key;
    const got = step(
      read.state,
      ev({
        type: 'identify.looked',
        key,
        look: { listed: true, status: 'active', state: 'in', listAt: 1 },
      }),
    );
    const view = idOf(got.state)?.view;
    expect(view?.s).toBe('offline');
    expect(JSON.stringify(view)).not.toMatch(/name/i);
  });

  it('check in now offline queues the read marked as from Look up', () => {
    const base = { ...look(), offline: { mode: 'list', listAt: 1, syncing: false } } as ScanState;
    const read = step(offlineLook(base), readOf('AAAA1111'));
    const key = (cmdsOf(read.cmds, 'identify.look' as never)[0] as unknown as { key: string }).key;
    const got = step(
      read.state,
      ev({
        type: 'identify.looked',
        key,
        look: { listed: true, status: 'active', state: null, listAt: 1 },
      }),
    );
    const go = step(got.state, ev({ type: 'identify.checkin', passId: 'P1' }));
    expect(cmdsOf(go.cmds, 'offline.decide')[0]).toMatchObject({ origin: 'identify' });
  });
});

describe('Check in now', () => {
  it('sends the identify id with the pass', () => {
    const { done } = opened();
    const go = step(done.state, ev({ type: 'identify.checkin', passId: 'P1' }));
    expect(cmdsOf(go.cmds, 'identify.checkin' as never)[0]).toMatchObject({
      passId: 'P1',
      identifyId: 'idn-1',
    });
    expect(go.state.loop.s).toBe('checking');
  });

  it('refuses a pass the record does not hold', () => {
    const { done } = opened();
    const go = step(done.state, ev({ type: 'identify.checkin', passId: 'OTHER' }));
    expect(hasCmd(go.cmds, 'identify.checkin' as never)).toBe(false);
  });
});

describe('Look up review fixes', () => {
  it('a mode switch is ignored while a check-in is out, so its verdict opens in the same mode', () => {
    const { done } = opened();
    const go = step(done.state, ev({ type: 'identify.checkin', passId: 'P1' }));
    const sw = step(go.state, ev({ type: 'identify.mode', mode: 'check_in' }));
    expect(idOf(sw.state)?.mode).toBe('identify');
    expect(hasCmd(sw.cmds, 'identify.persist' as never)).toBe(false);
  });

  it('a staff switch reset lets the next access load that staff member stored mode', () => {
    const reset = step(look(), ev({ type: 'identify.reset' }));
    const next = step(
      reset.state,
      ev({ type: 'identify.access', access: ACCESS, stored: 'identify' }),
    );
    expect(idOf(next.state)?.mode).toBe('identify');
  });

  it('IDENTIFY_DEVICE drops the mode like IDENTIFY_NOT_ALLOWED', () => {
    const read = step(look(), readOf('AAAA1111'));
    const key = (cmdsOf(read.cmds, 'identify' as never)[0] as unknown as { key: string }).key;
    const out = step(
      read.state,
      ev({ type: 'identify.failed', key, error: 'forbidden', code: 'IDENTIFY_DEVICE' }),
    );
    expect(idOf(out.state)).toMatchObject({ mode: 'check_in', dropped: true });
    expect(cmdsOf(out.cmds, 'identify.persist' as never)).toEqual([
      { c: 'identify.persist', mode: null },
    ]);
  });

  it('an online identify that times out falls back to the offline status read', () => {
    const s = { ...look(), offline: { mode: 'list', listAt: 1, syncing: false } } as ScanState;
    const read = step(s, readOf('AAAA1111'));
    const key = (cmdsOf(read.cmds, 'identify' as never)[0] as unknown as { key: string }).key;
    const out = step(
      read.state,
      ev({ type: 'identify.failed', key, error: 'timeout', code: null }),
    );
    expect(hasCmd(out.cmds, 'identify.look' as never)).toBe(true);
    expect(idOf(out.state)?.view?.s).toBe('checking');
  });
});
