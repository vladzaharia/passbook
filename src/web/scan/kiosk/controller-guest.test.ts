import { describe, expect, it } from 'vitest';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;

function setup(extra: Record<string, (b: unknown) => unknown>) {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => CONFIG,
    'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused: false }),
    'GET /scan/kiosk/live': () => ({ cursor: null, events: [] as unknown[] }),
    'GET /scan/kiosk/roster': () => ({
      entries: [],
      cursor: null,
      asOf: T0,
      validUntil: T0 + 3_600_000,
      sig: 's',
    }),
    ...extra,
  });
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: 'sc1',
    camera: () => 'available',
    battery: async () => ({ pct: 80, charging: true }),
  });
  return { clock, server, controller };
}

const gate = () => {
  let release: (v: unknown) => void = () => undefined;
  const wait = new Promise<unknown>((r) => {
    release = r;
  });
  return { wait, release };
};

describe('guest requests in flight', () => {
  const cases = [
    ['lookup', '/scan/kiosk/lookup', () => ({ kind: 'name_phone' as const, value: 'Robles 4417' })],
    ['code', '/scan/kiosk/code', () => ({ code: 'H6K34V5J' })],
  ] as const;

  for (const [name, path] of cases) {
    it(`${name}: a wipe aborts the request, and it never auto-retries`, async () => {
      const g = gate();
      const { controller, server } = setup({ [`POST ${path}`]: () => g.wait });
      await controller.start();
      if (name === 'lookup') {
        controller.dispatch({ type: 'open', to: 'lookup', kind: 'name_phone' });
        controller.dispatch({ type: 'edit', value: 'Robles 4417' });
        controller.dispatch({ type: 'lookupGo' });
      } else {
        controller.dispatch({ type: 'open', to: 'code' });
        controller.dispatch({ type: 'edit', value: 'H6K34V5J' });
        controller.dispatch({ type: 'codeGo' });
      }
      await Promise.resolve();
      const call = server.called('POST', path)[0];
      expect(call?.opts?.retry).toBe(false);
      expect(call?.opts?.signal?.aborted).toBe(false);
      controller.dispatch({ type: 'done' });
      expect(call?.opts?.signal?.aborted).toBe(true);
      g.release({ screen: 'welcome', greet: 'Ada' });
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.getState().screen).toEqual({ s: 'home' });
      controller.stop();
    });
  }

  it('confirm is sent once, with no auto-retry (its handles are single use)', async () => {
    const g = gate();
    const { controller, server } = setup({ 'POST /scan/kiosk/confirm': () => g.wait });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'lookup', kind: 'email' });
    controller.dispatch({
      type: 'view',
      epoch: controller.getState().epoch,
      source: 'lookup',
      view: { screen: 'choose', rows: [{ handle: 'h1', firstName: 'Maya', serialTail: '42' }] },
    });
    controller.dispatch({ type: 'pick', handle: 'h1' });
    controller.dispatch({ type: 'confirm' });
    await Promise.resolve();
    expect(server.called('POST', '/scan/kiosk/confirm')[0]?.opts?.retry).toBe(false);
    g.release({ screen: 'welcome', greet: 'Maya' });
    controller.stop();
  });

  it('a stop aborts what is in flight', async () => {
    const g = gate();
    const { controller, server } = setup({ 'POST /scan/kiosk/code': () => g.wait });
    await controller.start();
    controller.dispatch({ type: 'open', to: 'code' });
    controller.dispatch({ type: 'edit', value: 'H6K34V5J' });
    controller.dispatch({ type: 'codeGo' });
    await Promise.resolve();
    controller.stop();
    expect(server.called('POST', '/scan/kiosk/code')[0]?.opts?.signal?.aborted).toBe(true);
    g.release({ screen: 'welcome', greet: 'Ada' });
  });
});
