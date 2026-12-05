import { describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { ScanApiError } from '../api/scan-api.ts';
import { createKioskController } from './controller.ts';
import { type EffectEnv, runEffect } from './effects.ts';
import { CONFIG, fresh, run, T0 } from './fixtures.test-support.ts';
import { nextDeadline } from './reduce.ts';
import { staffErrorText } from './staff-errors.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';
import { KIOSK_TIMING as T } from './timing.ts';

const scan = { type: 'scan', code: 'ABC', method: 'camera' } as const;

describe('a hung request', () => {
  it('ends Checking at the desk after the timeout and drops the late answer', () => {
    const checking = run(fresh(), [[T0, scan]]).state;
    expect(checking.screen.s).toBe('checking');
    expect(nextDeadline(checking)).toBe(T0 + T.CHECKING_DELAY);
    const shown = run(checking, [[T0 + T.CHECKING_DELAY, { type: 'tick' }]]).state;
    expect(nextDeadline(shown)).toBe(T0 + T.CHECK_TIMEOUT);
    const out = run(shown, [[T0 + T.CHECK_TIMEOUT, { type: 'tick' }]]).state;
    expect(out.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
    expect(out.epoch).toBeGreaterThan(checking.epoch);
    const late = run(out, [
      [
        T0 + T.CHECK_TIMEOUT + 1,
        { type: 'view', epoch: checking.epoch, source: 'pass', view: { screen: 'welcome' } },
      ],
    ]).state;
    expect(late.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  });
});

describe('staff codes', () => {
  it('a shared PIN that asks for a name reads as a wrong PIN', () => {
    expect(staffErrorText('STAFF_NAME_REQUIRED')).toBe(KIOSK_COPY.staff.pinWrong);
  });
});

function setup() {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => CONFIG,
    'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused: false }),
    'GET /scan/kiosk/live': () => ({ cursor: null, events: [] }),
    'GET /scan/kiosk/roster': () => ({
      entries: [],
      cursor: null,
      asOf: T0,
      validUntil: T0 + 3_600_000,
      sig: 's',
    }),
  });
  const onExit = vi.fn();
  const controller = createKioskController({ api: server.api, clock, scannerId: 'sc1', onExit });
  return { clock, server, controller, onExit };
}

describe('stop', () => {
  it('ends a staff sign-in the screen still holds', async () => {
    const s = setup();
    s.server.staff.staffSignIn.mockResolvedValue({
      staff: { name: 'Dana', role: 'desk' },
      expiresAt: T0 + 120_000,
    });
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    expect(s.controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
    s.controller.stop();
    await s.clock.advance(10);
    expect(s.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
  });
});

describe('device gone', () => {
  it('ends once: a success then another gone answer does nothing more', async () => {
    const s = setup();
    const gone = new ScanApiError({ status: 401, code: 'SCANNER_REVOKED', detail: 'x' });
    const ok = { staff: { name: 'Dana', role: 'desk' }, expiresAt: T0 + 120_000 };
    s.server.staff.staffSignIn.mockRejectedValueOnce(gone);
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    await vi.waitFor(() => expect(s.onExit).toHaveBeenCalledTimes(1));
    s.server.staff.staffSignIn.mockResolvedValueOnce(ok);
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    s.controller.dispatch({ type: 'done' });
    s.server.staff.staffSignIn.mockRejectedValueOnce(gone);
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    expect(s.onExit).toHaveBeenCalledTimes(1);
  });
});

describe('typed text', () => {
  it('goes when the page is hidden', async () => {
    const s = setup();
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'lookup', kind: 'name_phone' });
    s.controller.dispatch({ type: 'edit', value: 'Robles 4417' });
    s.controller.hide();
    expect(s.controller.getState().screen.s).toBe('home');
  });

  it('goes from a walk-in form too', async () => {
    const s = setup();
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'walkin' });
    s.controller.hide();
    expect(s.controller.getState().screen.s).toBe('home');
  });

  it('an edit while a lookup is sent still counts as input', () => {
    const open = run(fresh(), [
      [T0, { type: 'open', to: 'lookup', kind: 'name_phone' }],
      [T0 + 1, { type: 'edit', value: 'Robles 4417' }],
      [T0 + 2, { type: 'lookupGo' }],
    ]).state;
    const later = run(open, [[T0 + 9000, { type: 'edit', value: 'x' }]]).state;
    expect(later.idle.lastInputAt).toBe(T0 + 9000);
  });
});

describe('a confirm in flight', () => {
  it('is sent without the wipe signal, and its answer still reaches the reducer', async () => {
    const confirm = vi.fn().mockResolvedValue({ screen: 'welcome' });
    const dispatch = vi.fn();
    const abort = new AbortController();
    await runEffect({ t: 'confirm', epoch: 3, handles: ['h1'] }, {
      api: { confirm },
      dispatch,
      signal: () => abort.signal,
    } as unknown as EffectEnv);
    expect(confirm.mock.calls[0]).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'view', epoch: 3, source: 'confirm' }),
    );
  });
});
