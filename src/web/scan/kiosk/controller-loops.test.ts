import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { createMemoryKioskStores } from './offline-store.ts';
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
    'POST /scan': () => ({ screen: 'see_desk' }),
    'POST /scan/kiosk/staff/pause': () => ({ paused: true }),
    'POST /scan/kiosk/staff/resume': () => ({ paused: false }),
    ...extra,
  });
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: 'sc1',
    onExit: vi.fn(),
  });
  return { clock, server, controller };
}

async function signIn(s: ReturnType<typeof setup>) {
  s.controller.dispatch({ type: 'open', to: 'staff' });
  s.controller.dispatch({ type: 'staffPin', pin: '123456' });
  await s.clock.advance(10);
}

describe('heartbeat and poll under failure', () => {
  it('waits longer after each failed heartbeat, up to a cap, and resets on success', async () => {
    let fail = true;
    const s = setup({
      'POST /scan/kiosk/heartbeat': () => {
        if (fail) throw new ScanApiError({ status: 500, code: 'x', detail: 'x' });
        return { configEpoch: 1, paused: false };
      },
    });
    await s.controller.start();
    await s.clock.advance(0);
    const beats = () => s.server.called('POST', '/scan/kiosk/heartbeat').length;
    expect(beats()).toBe(1);
    await s.clock.advance(30_000);
    expect(beats()).toBe(1);
    await s.clock.advance(30_000);
    expect(beats()).toBe(2);
    fail = false;
    await s.clock.advance(120_000);
    expect(beats()).toBe(3);
    await s.clock.advance(30_000);
    expect(beats()).toBe(4);
    s.controller.stop();
  });

  it('keeps the normal cadence after a 4xx answer', async () => {
    const s = setup({
      'POST /scan/kiosk/heartbeat': () => {
        throw new ScanApiError({ status: 403, code: 'x', detail: 'x' });
      },
    });
    await s.controller.start();
    await s.clock.advance(0);
    await s.clock.advance(30_000);
    expect(s.server.called('POST', '/scan/kiosk/heartbeat')).toHaveLength(2);
    s.controller.stop();
  });

  it('ends once and stops the loops when revoked answers come back after a success', async () => {
    let n = 0;
    const onExit = vi.fn();
    const s = setup({
      'POST /scan/kiosk/heartbeat': () => {
        if (n++ % 2 === 0)
          throw new ScanApiError({ status: 401, code: 'SCANNER_REVOKED', detail: 'x' });
        return { configEpoch: 1, paused: false };
      },
    });
    const stores = createMemoryKioskStores();
    const wipe = vi.spyOn(stores.queue, 'clear');
    const controller = createKioskController({
      api: s.server.api,
      clock: s.clock,
      scannerId: 'sc1',
      offlineStores: stores,
      onExit,
    });
    await controller.start();
    await s.clock.advance(0);
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    const beats = s.server.called('POST', '/scan/kiosk/heartbeat').length;
    await s.clock.advance(30_000);
    await s.clock.advance(30_000);
    await s.clock.advance(30_000);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(s.server.called('POST', '/scan/kiosk/heartbeat')).toHaveLength(beats);
    controller.stop();
  });

  it('does not re-pause from a heartbeat answer older than a resume', async () => {
    let release: (v: unknown) => void = () => undefined;
    let n = 0;
    const s = setup({
      'POST /scan/kiosk/heartbeat': () => {
        n++;
        if (n < 2) return { configEpoch: 1, paused: false };
        return new Promise((r) => (release = r));
      },
    });
    await s.controller.start();
    await s.clock.advance(30_000);
    await signIn(s);
    await s.controller.staff.pause();
    s.controller.dispatch({ type: 'open', to: 'staff' });
    s.controller.dispatch({ type: 'staffPin', pin: '123456' });
    await s.clock.advance(10);
    await s.controller.staff.resume();
    release({ configEpoch: 1, paused: true });
    await s.clock.advance(10);
    expect(s.controller.getState().halt).toBeNull();
    s.controller.stop();
  });

  it('shares one config load between the heartbeat and the hub poll', async () => {
    let release: (v: unknown) => void = () => undefined;
    let loads = 0;
    const s = setup({
      'GET /scan/kiosk/config': () => {
        loads++;
        if (loads === 1) return CONFIG;
        return new Promise((r) => (release = r));
      },
      'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 2, paused: false }),
      'GET /scan/kiosk/live': () => ({ cursor: 'c', events: [{ kind: 'config_changed' }] }),
    });
    await s.controller.start();
    await s.clock.advance(5000);
    expect(loads).toBe(2);
    release({ ...CONFIG, configEpoch: 2 });
    await s.clock.advance(10);
    s.controller.stop();
  });
});

describe('leaving the staff menu', () => {
  it('a resume that finishes late does not wipe a guest flow', async () => {
    let release: (v: unknown) => void = () => undefined;
    const s = setup({
      'POST /scan/kiosk/staff/resume': () => new Promise((r) => (release = r)),
    });
    await s.controller.start();
    await signIn(s);
    const done = s.controller.staff.resume();
    s.controller.dispatch({ type: 'done' });
    s.controller.read('PASS1', 'camera');
    await s.clock.advance(10);
    expect(s.controller.getState().screen.s).toBe('view');
    release({ paused: false });
    await done;
    expect(s.controller.getState().screen.s).toBe('view');
    s.controller.stop();
  });

  it('signs out when the page is hidden, and retries a failed sign-out once', async () => {
    const s = setup();
    s.server.staff.staffSignOut.mockRejectedValueOnce(new Error('net'));
    await s.controller.start();
    await signIn(s);
    s.controller.hide();
    await s.clock.advance(10);
    expect(s.controller.getState().screen.s).toBe('home');
    expect(s.server.staff.staffSignOut).toHaveBeenCalledTimes(1);
    await s.clock.advance(3000);
    expect(s.server.staff.staffSignOut).toHaveBeenCalledTimes(2);
    s.controller.stop();
  });
});
