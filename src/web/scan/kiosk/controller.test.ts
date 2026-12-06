import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { rosterHash } from '../offline/hash.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;
const heartbeat = () => ({ configEpoch: 1, paused: false });
const noEvents = () => ({ cursor: null, events: [] as unknown[] });

function setup(extra: Record<string, (b: unknown) => unknown> = {}, config = CONFIG) {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => config,
    'POST /scan/kiosk/heartbeat': heartbeat,
    'GET /scan/kiosk/live': noEvents,
    'GET /scan/kiosk/roster': () => ({
      entries: [],
      cursor: null,
      asOf: T0,
      validUntil: T0 + 3_600_000,
      sig: 's',
    }),
    ...extra,
  });
  const reported: string[] = [];
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: 'sc1',
    camera: () => 'available',
    battery: async () => ({ pct: 80, charging: true }),
    report: (code) => reported.push(code),
  });
  return { clock, server, controller, reported };
}

describe('start and heartbeat', () => {
  it('loads the config, then posts a heartbeat of screen, battery and camera every 30 s', async () => {
    const { clock, server, controller } = setup();
    await controller.start();
    await clock.advance(0);
    expect(controller.getState().config?.name).toBe('Kiosk 1');
    expect(server.called('POST', '/scan/kiosk/heartbeat')[0]?.body).toEqual({
      screen: 'home',
      camera: 'available',
      battery: { pct: 80, charging: true },
    });
    await clock.advance(30_000);
    await clock.advance(30_000);
    expect(server.called('POST', '/scan/kiosk/heartbeat')).toHaveLength(3);
    controller.stop();
  });

  it('shows the paused slate when the heartbeat says paused, and clears it', async () => {
    let paused = true;
    const { clock, controller } = setup({
      'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused }),
    });
    await controller.start();
    await clock.advance(0);
    expect(controller.getState().halt).toBe('paused');
    paused = false;
    await clock.advance(30_000);
    expect(controller.getState().halt).toBeNull();
    controller.stop();
  });

  it('shows the desk slate when the plan drops Kiosk, and clears it when it is back', async () => {
    let lapsed = true;
    const { clock, controller } = setup({
      'POST /scan/kiosk/heartbeat': () => {
        if (lapsed)
          throw new ScanApiError({ status: 403, code: 'FEATURE_NOT_INCLUDED', detail: 'x' });
        return heartbeat();
      },
    });
    await controller.start();
    await clock.advance(0);
    expect(controller.getState().halt).toBe('suspended');
    lapsed = false;
    await clock.advance(30_000);
    expect(controller.getState().halt).toBeNull();
    controller.stop();
  });

  it('reloads the config when the epoch moves', async () => {
    let epoch = 1;
    const { clock, server, controller } = setup({
      'POST /scan/kiosk/heartbeat': () => ({ configEpoch: epoch, paused: false }),
      'GET /scan/kiosk/config': () => ({ ...CONFIG, configEpoch: epoch }),
    });
    await controller.start();
    await clock.advance(0);
    epoch = 2;
    await clock.advance(30_000);
    expect(controller.getState().config?.configEpoch).toBe(2);
    expect(server.called('GET', '/scan/kiosk/config').length).toBe(2);
    controller.stop();
  });
});

describe('a pass scan', () => {
  it('shows the server answer, holds 4 s, then wipes to home', async () => {
    const { clock, controller } = setup({
      'POST /scan': () => ({ screen: 'welcome', greet: 'Ada' }),
    });
    await controller.start();
    await clock.advance(0);
    controller.read('CODE1', 'camera');
    await clock.advance(10);
    expect(controller.getState().screen).toMatchObject({ s: 'view', view: { greet: 'Ada' } });
    await clock.advance(4_000);
    expect(controller.getState().screen).toEqual({ s: 'home' });
    controller.stop();
  });

  it('drops an answer that arrives after the screen was reset', async () => {
    let release: (v: unknown) => void = () => undefined;
    const slow = new Promise((r) => {
      release = r;
    });
    const { clock, controller } = setup({
      'POST /scan': () => slow as never,
    });
    await controller.start();
    controller.read('CODE1', 'hid');
    controller.dispatch({ type: 'done' });
    release({ screen: 'welcome', greet: 'Ada' });
    await clock.advance(10);
    expect(controller.getState().screen).toEqual({ s: 'home' });
    controller.stop();
  });
});

describe('offline', () => {
  it('answers from the list with a generic greeting, then sends the read when back online', async () => {
    const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const h = await rosterHash(code);
    const { server, controller } = setup({
      'GET /scan/kiosk/roster': () => ({
        entries: [{ h, status: 'active', state: null }],
        cursor: null,
        asOf: T0,
        validUntil: T0 + 3_600_000,
        sig: 's',
      }),
      'POST /scan': () => {
        throw Object.assign(new Error('x'), { status: 0 });
      },
      'POST /scan/kiosk/batch': (b) => ({
        items: (b as { items: { idempotencyKey: string }[] }).items.map((i) => ({
          idempotencyKey: i.idempotencyKey,
          synced: true,
        })),
      }),
    });
    await controller.start();
    await vi.waitFor(() => expect(controller.getState().rosterQualifies).toBe(true));
    controller.dispatch({ type: 'net', online: false });
    controller.read(code, 'camera');
    await vi.waitFor(() =>
      expect(controller.getState().screen).toMatchObject({
        s: 'view',
        view: { screen: 'welcome' },
      }),
    );
    expect(JSON.stringify(controller.getState().screen)).not.toContain('greet');
    controller.dispatch({ type: 'net', online: true });
    await vi.waitFor(() => expect(server.called('POST', '/scan/kiosk/batch')).toHaveLength(1));
    const batch = server.called('POST', '/scan/kiosk/batch');
    expect(batch[0]?.body).toMatchObject({ items: [{ code, method: 'camera' }] });
    controller.stop();
  });

  it('says see the desk when a scan cannot be answered from the list', async () => {
    const { controller } = setup();
    await controller.start();
    controller.dispatch({ type: 'net', online: false });
    controller.read('NOTLISTED', 'camera');
    await vi.waitFor(() =>
      expect(controller.getState().screen).toMatchObject({ view: { screen: 'see_desk' } }),
    );
    controller.stop();
  });
});

describe('help and admit (K-D18)', () => {
  const view = (state: string, extra = {}) => ({
    id: 'h1',
    state,
    expiresAt: T0 + 9e6,
    onTheWay: false,
    ...extra,
  });

  it('redeems an approval with the request id while the waiting screen is up', async () => {
    let state = 'open';
    const { clock, server, controller } = setup({
      'POST /scan/help': () => view('open'),
      'GET /scan/help/{id}': () => view(state, state === 'approved' ? { handle: 'hd1' } : {}),
      'POST /scan/kiosk/confirm': () => ({ screen: 'welcome' }),
    });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'admit', scanId: 'sc-9' });
    await clock.advance(10);
    expect(server.called('POST', '/scan/help')[0]?.body).toMatchObject({
      topic: 'kiosk_admit',
      scanId: 'sc-9',
    });
    state = 'approved';
    await clock.advance(5_000);
    expect(server.called('POST', '/scan/kiosk/confirm')[0]?.body).toEqual({
      handles: ['hd1'],
      approval: { requestId: 'h1' },
    });
    expect(controller.getState().screen).toMatchObject({ s: 'view', view: { screen: 'welcome' } });
    controller.stop();
  });

  it('never redeems after Done, and cancels the request', async () => {
    const { clock, server, controller } = setup({
      'POST /scan/help': () => view('open'),
      'POST /scan/help/{id}/cancel': () => view('cancelled'),
      'GET /scan/help/{id}': () => view('approved', { handle: 'hd1' }),
      'POST /scan/kiosk/confirm': () => ({ screen: 'welcome' }),
    });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'admit', scanId: 'sc-9' });
    await clock.advance(10);
    controller.dispatch({ type: 'done' });
    await clock.advance(10_000);
    expect(server.called('POST', '/scan/help/h1/cancel')).toHaveLength(1);
    expect(server.called('POST', '/scan/kiosk/confirm')).toHaveLength(0);
    controller.stop();
  });

  it('unstaffed text shows when the help request cannot be raised', async () => {
    const { clock, controller, reported } = setup({
      'POST /scan/help': () => {
        throw new Error('down');
      },
    });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'help' });
    await clock.advance(10);
    expect(controller.getState().screen).toMatchObject({ s: 'help', phase: 'unstaffed' });
    expect(reported).toContain('kiosk.help_raise_failed');
    controller.stop();
  });
});

describe('hub events', () => {
  it('shows Opened on your phone when the handoff is opened, then home', async () => {
    let events: unknown[] = [];
    const { clock, controller } = setup({
      'POST /scan': () => ({
        screen: 'welcome',
        handoff: { id: 'ho1', url: 'https://x.test/h/t', expiresAt: T0 + 9e6 },
      }),
      'POST /scan/kiosk/handoff/{id}/revoke': () => undefined,
      'GET /scan/kiosk/live': () => ({ cursor: 'c1', events }),
    });
    await controller.start();
    controller.read('C', 'camera');
    await clock.advance(10);
    events = [{ kind: 'handoff_opened', id: 'ho1' }];
    await clock.advance(5_000);
    expect(controller.getState().screen.s).toBe('opened');
    await clock.advance(3_000);
    expect(controller.getState().screen.s).toBe('home');
    controller.stop();
  });

  it('revokes the handoff on Done', async () => {
    const { clock, server, controller } = setup({
      'POST /scan': () => ({
        screen: 'welcome',
        handoff: { id: 'ho1', url: 'https://x.test/h/t', expiresAt: T0 + 9e6 },
      }),
      'POST /scan/kiosk/handoff/{id}/revoke': () => undefined,
    });
    await controller.start();
    controller.read('C', 'camera');
    await clock.advance(10);
    controller.dispatch({ type: 'done' });
    await clock.advance(10);
    expect(server.called('POST', '/scan/kiosk/handoff/ho1/revoke')).toHaveLength(1);
    controller.stop();
  });
});

describe('failures that are not a dead connection', () => {
  it('keeps the kiosk online on a 401 or 5xx heartbeat, and reports it', async () => {
    let status = 401;
    const fail = () => {
      throw new ScanApiError({ status, code: 'x', detail: 'no' });
    };
    const { clock, controller, reported } = setup({
      'POST /scan/kiosk/heartbeat': fail,
      'GET /scan/kiosk/live': fail,
    });
    await controller.start();
    await clock.advance(0);
    expect(controller.getState().net.online).toBe(true);
    status = 0;
    await clock.advance(60_000);
    expect(controller.getState().net.online).toBe(false);
    expect(reported).toContain('kiosk.heartbeat_failed');
    controller.stop();
  });
});

describe('admit from afar', () => {
  it('sends the scan under an id and raises that id as kiosk_admit', async () => {
    const { clock, server, controller } = setup({
      'POST /scan': () => ({ screen: 'see_desk' }),
      'POST /scan/help': () => ({ id: 'h1', state: 'open', expiresAt: T0 + 9e6, onTheWay: false }),
    });
    await controller.start();
    expect(controller.askAdmit()).toBe(false);
    controller.read('CODE', 'camera');
    await clock.advance(10);
    const sent = (server.called('POST', '/scan')[0]?.body as { scanId: string } | undefined)
      ?.scanId;
    expect(sent).toBeTruthy();
    expect(controller.askAdmit()).toBe(true);
    await clock.advance(10);
    expect(server.called('POST', '/scan/help')[0]?.body).toMatchObject({
      topic: 'kiosk_admit',
      scanId: sent,
    });
    controller.stop();
  });
});

describe('staff menu', () => {
  it('signs in with the shared PIN call and signs out after 20 s of no touch', async () => {
    const { clock, server, controller } = setup();
    server.staff.staffSignIn.mockResolvedValue({
      staff: { name: 'Sam', role: 'desk' },
      expiresAt: T0 + 120_000,
    });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'staff' });
    controller.dispatch({ type: 'staffPin', pin: '123456' });
    await clock.advance(10);
    expect(server.staff.staffSignIn).toHaveBeenCalledWith({ pin: '123456' });
    expect(controller.getState().screen).toMatchObject({ s: 'staff', phase: 'menu' });
    await clock.advance(15_000);
    controller.dispatch({ type: 'touch' });
    await clock.advance(15_000);
    expect(controller.getState().screen.s).toBe('staff');
    await clock.advance(5_100);
    expect(controller.getState().screen.s).toBe('home');
    expect(server.staff.staffSignOut).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('counts a refused PIN and stays on the pad', async () => {
    const { clock, server, controller } = setup();
    server.staff.staffSignIn.mockRejectedValue(new Error('no'));
    await controller.start();
    controller.dispatch({ type: 'open', to: 'staff' });
    controller.dispatch({ type: 'staffPin', pin: '000000' });
    await clock.advance(10);
    expect(controller.getState().screen).toMatchObject({ s: 'staff', phase: 'pin', refusals: 1 });
    controller.stop();
  });
});
