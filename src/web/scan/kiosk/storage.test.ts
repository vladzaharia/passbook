import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const PII = 'Zelda Quimby zq@example.test';

afterEach(() => vi.unstubAllGlobals());

describe('kiosk storage', () => {
  it('writes nothing a guest typed or scanned to any browser store', async () => {
    const writes: string[] = [];
    const spy = (name: string) => ({
      getItem: () => null,
      setItem: (k: string, v: string) => writes.push(`${name}:${k}=${v}`),
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    });
    vi.stubGlobal('localStorage', spy('local'));
    vi.stubGlobal('sessionStorage', spy('session'));
    const idb = { open: vi.fn(() => writes.push('idb')) };
    vi.stubGlobal('indexedDB', idb);
    const caches = { open: vi.fn(() => writes.push('caches')) };
    vi.stubGlobal('caches', caches);

    const clock = fakeClock(1_000_000);
    const server = fakeKioskServer({
      'GET /scan/kiosk/config': () => CONFIG,
      'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused: false }),
      'GET /scan/kiosk/live': () => ({ cursor: null, events: [] }),
      'GET /scan/kiosk/roster': () => ({
        entries: [],
        cursor: null,
        asOf: 1_000_000,
        validUntil: 2_000_000,
        sig: 's',
      }),
      'POST /scan/kiosk/lookup': () => ({ screen: 'see_desk' }),
      'POST /scan': () => {
        throw Object.assign(new Error('x'), { status: 0 });
      },
    });
    const c = createKioskController({ api: server.api, clock, scannerId: 'sc1' });
    await c.start();
    c.dispatch({ type: 'open', to: 'lookup', kind: 'email' });
    c.dispatch({ type: 'edit', value: PII });
    c.dispatch({ type: 'lookupGo' });
    c.dispatch({ type: 'done' });
    c.dispatch({ type: 'net', online: false });
    c.read(PII, 'camera');
    await vi.waitFor(() => expect(c.getState().screen.s).toBe('view'));
    c.stop();

    expect(writes).toEqual([]);
    expect(idb.open).not.toHaveBeenCalled();
    expect(caches.open).not.toHaveBeenCalled();
  });
});
