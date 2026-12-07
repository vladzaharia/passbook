import { describe, expect, it } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;

const flags = { paused: false };

function setup(
  beat: (body: unknown) => unknown = () => ({ configEpoch: 1, paused: flags.paused }),
) {
  flags.paused = false;
  const clock = fakeClock(T0);
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => CONFIG,
    'POST /scan/kiosk/heartbeat': beat,
    'GET /scan/kiosk/live': () => ({ cursor: null, events: [] }),
  });
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: 'sc1',
  });
  const screens = () =>
    server
      .called('POST', '/scan/kiosk/heartbeat')
      .map((c) => (c.body as { screen: string }).screen);
  return { clock, server, controller, screens };
}

describe('early heartbeat on a screen change', () => {
  it('sends a beat at once when the reported screen changes', async () => {
    const s = setup();
    await s.controller.start();
    await s.clock.advance(0);
    expect(s.screens()).toEqual(['home']);
    flags.paused = true;
    s.controller.dispatch({ type: 'halt', halt: 'paused' });
    await s.clock.advance(0);
    expect(s.screens()).toEqual(['home', 'paused']);
    s.controller.stop();
  });

  it('sends one immediate and one trailing beat with the final screen', async () => {
    const s = setup();
    await s.controller.start();
    await s.clock.advance(0);
    flags.paused = true;
    s.controller.dispatch({ type: 'halt', halt: 'paused' });
    await s.clock.advance(500);
    flags.paused = false;
    s.controller.dispatch({ type: 'halt', halt: null });
    s.controller.dispatch({ type: 'halt', halt: 'closed' });
    await s.clock.advance(1000);
    expect(s.screens()).toEqual(['home', 'paused']);
    await s.clock.advance(600);
    expect(s.screens()).toEqual(['home', 'paused', 'closed']);
    s.controller.stop();
  });

  it('resumes the 30 s cadence from the last sent beat', async () => {
    const s = setup();
    await s.controller.start();
    await s.clock.advance(0);
    await s.clock.advance(10_000);
    flags.paused = true;
    s.controller.dispatch({ type: 'halt', halt: 'paused' });
    await s.clock.advance(0);
    await s.clock.advance(29_000);
    expect(s.screens()).toHaveLength(2);
    await s.clock.advance(1000);
    expect(s.screens()).toHaveLength(3);
    s.controller.stop();
  });

  it('sends no early beat while heartbeats fail', async () => {
    const s = setup(() => {
      throw new ScanApiError({ status: 500, code: 'x', detail: 'x' });
    });
    await s.controller.start();
    await s.clock.advance(0);
    s.controller.dispatch({ type: 'halt', halt: 'paused' });
    await s.clock.advance(5000);
    expect(s.screens()).toEqual(['home']);
    s.controller.stop();
  });

  it('never overlaps requests', async () => {
    let release: (v: unknown) => void = () => undefined;
    let n = 0;
    let open = 0;
    let most = 0;
    const s = setup(async () => {
      n++;
      open++;
      most = Math.max(most, open);
      if (n === 2) await new Promise((r) => (release = r));
      open--;
      return { configEpoch: 1, paused: n === 2 ? false : flags.paused };
    });
    await s.controller.start();
    await s.clock.advance(0);
    s.controller.dispatch({ type: 'halt', halt: 'paused' });
    await s.clock.advance(0);
    s.controller.dispatch({ type: 'halt', halt: 'closed' });
    await s.clock.advance(3000);
    expect(s.screens()).toHaveLength(2);
    release(undefined);
    await s.clock.advance(0);
    expect(s.screens()).toEqual(['home', 'paused', 'closed']);
    expect(most).toBe(1);
    s.controller.stop();
  });
});
