import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;

function setup(extra: Record<string, (b: unknown) => unknown> = {}) {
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
    'POST /scan': () => ({ screen: 'see_desk', overridable: true }),
    'POST /scan/kiosk/staff/admit': () => ({ screen: 'welcome', greet: 'Maya' }),
    'POST /scan/kiosk/staff/pause': () => ({ paused: true }),
    'POST /scan/kiosk/staff/resume': () => ({ paused: false }),
    'POST /scan/kiosk/staff/exit': () => ({ unpaired: true }),
    ...extra,
  });
  server.staff.staffSignIn.mockResolvedValue({
    staff: { name: 'Dana', role: 'desk' },
    expiresAt: T0 + 120_000,
  });
  const onExit = vi.fn();
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: 'sc1',
    onExit,
  });
  return { clock, server, controller, onExit };
}

async function signIn(s: ReturnType<typeof setup>) {
  await s.controller.start();
  s.controller.dispatch({ type: 'open', to: 'staff' });
  s.controller.dispatch({ type: 'staffPin', pin: '123456' });
  await s.clock.advance(10);
}

describe('staff menu actions', () => {
  it('pauses: the slate shows and the menu session ends', async () => {
    const s = setup();
    await signIn(s);
    await s.controller.staff.pause();
    expect(s.server.called('POST', '/scan/kiosk/staff/pause')).toHaveLength(1);
    expect(s.controller.getState().halt).toBe('paused');
    expect(s.controller.getState().screen.s).toBe('home');
    await s.clock.advance(10);
    expect(s.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
  });

  it('resumes from the paused slate', async () => {
    const s = setup();
    await signIn(s);
    await s.controller.staff.pause();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    await s.controller.staff.resume();
    expect(s.controller.getState().halt).toBeNull();
    expect(s.controller.getState().screen.s).toBe('home');
  });

  it('admits the last refusal and shows the guest the answer', async () => {
    const s = setup();
    await s.controller.start();
    s.controller.read('PASS1', 'camera');
    await s.clock.advance(10);
    expect(s.controller.getState().lastRefusal).not.toBeNull();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    await s.controller.staff.admit({ lastRefusal: true });
    expect(s.server.called('POST', '/scan/kiosk/staff/admit')[0]?.body).toEqual({
      lastRefusal: true,
    });
    const sc = s.controller.getState().screen;
    expect(sc).toMatchObject({ s: 'view', view: { screen: 'welcome' } });
    expect(s.controller.getState().lastRefusal).toBeNull();
    expect(s.server.called('DELETE', '/scan/staff')).toHaveLength(1);
  });

  it('drops the admit answer when the screen moved during the call', async () => {
    let release: (v: unknown) => void = () => undefined;
    const s = setup({
      'POST /scan/kiosk/staff/admit': () => new Promise((r) => (release = r)),
    });
    await signIn(s);
    const done = s.controller.staff.admit({ lastRefusal: true });
    s.controller.dispatch({ type: 'done' });
    release({ screen: 'welcome', greet: 'Maya' });
    await done;
    expect(s.controller.getState().screen).not.toMatchObject({ s: 'view' });
  });

  it('ends a sign-in whose outcome is unknown', async () => {
    const s = setup();
    s.server.staff.staffSignIn.mockRejectedValue(
      new ScanApiError({ status: 502, code: 'invalid_response', detail: 'x' }),
    );
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    expect(s.server.called('DELETE', '/scan/staff')).toHaveLength(1);
  });

  it('does not end a refused sign-in', async () => {
    const s = setup();
    s.server.staff.staffSignIn.mockRejectedValue(
      new ScanApiError({ status: 401, code: 'STAFF_PIN', detail: 'x' }),
    );
    await s.controller.start();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    expect(s.server.called('DELETE', '/scan/staff')).toHaveLength(0);
  });

  it('keeps the menu and throws when admit is refused', async () => {
    const s = setup({
      'POST /scan/kiosk/staff/admit': () => {
        throw new ScanApiError({ status: 409, code: 'KIOSK_NO_REFUSAL', detail: 'x' });
      },
    });
    await signIn(s);
    await expect(s.controller.staff.admit({ lastRefusal: true })).rejects.toMatchObject({
      code: 'KIOSK_NO_REFUSAL',
    });
    expect(s.controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
  });

  it('unpairs with a fresh PIN and hands the device back to the app', async () => {
    const s = setup();
    await signIn(s);
    await s.controller.staff.exit('654321');
    expect(s.server.called('POST', '/scan/kiosk/staff/exit')[0]?.body).toEqual({ pin: '654321' });
    expect(s.onExit).toHaveBeenCalledTimes(1);
  });

  it('does not leave kiosk mode when the exit PIN is refused', async () => {
    const s = setup({
      'POST /scan/kiosk/staff/exit': () => {
        throw new ScanApiError({ status: 400, code: 'PIN_INVALID', detail: 'x' });
      },
    });
    await signIn(s);
    await expect(s.controller.staff.exit('000000')).rejects.toBeInstanceOf(ScanApiError);
    expect(s.onExit).not.toHaveBeenCalled();
  });
});

describe('a device that is no longer paired', () => {
  it('leaves kiosk mode, once, on a 401 unpaired from the heartbeat', async () => {
    const gone = () => {
      throw new ScanApiError({ status: 401, code: 'SCANNER_REVOKED', detail: 'x' });
    };
    const s = setup({
      'POST /scan/kiosk/heartbeat': gone,
      'GET /scan/kiosk/live': gone,
      'GET /scan/kiosk/roster': gone,
    });
    await s.controller.start();
    await s.clock.advance(31_000);
    expect(s.onExit).toHaveBeenCalledTimes(1);
    s.controller.stop();
  });

  it('leaves kiosk mode on a 401 from a staff call', async () => {
    const s = setup({
      'POST /scan/kiosk/staff/pause': () => {
        throw new ScanApiError({ status: 401, code: 'SCANNER_UNAUTHENTICATED', detail: 'x' });
      },
    });
    await signIn(s);
    await expect(s.controller.staff.pause()).rejects.toBeInstanceOf(ScanApiError);
    expect(s.onExit).toHaveBeenCalledTimes(1);
  });
});

describe('the staff session length', () => {
  it('locks the menu 20 s after the last touch and signs out', async () => {
    const s = setup();
    await signIn(s);
    await s.clock.advance(20_100);
    expect(s.controller.getState().screen.s).toBe('home');
    expect(s.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
  });
});
