import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kioskKeys } from '../../../admin/scanning/kiosk/kiosk-api.ts';
import { createLobbyDeviceAdapter, LAG_TRIES } from './lobby-device.ts';

const scope = { orgId: 'o1' };
const status = (screen: string | null, at: number | null) => ({
  screen,
  at,
  battery: null,
  camera: null,
  nfcReader: null,
  today: { pass: 0, findMe: 0, code: 0, walkIn: 0, group: 0, leaving: 0 },
  help: { opened: 0, medianAnswerS: null },
  misses: { today: 0, locked: false },
  pinLocked: false,
  pinLockScope: 'device',
});

let qc: QueryClient;
let screens: (string | null)[];
let calls: string[];
const sleep = vi.fn(async () => {});
const adapter = createLobbyDeviceAdapter({ sleep });

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  screens = ['home'];
  calls = [];
  sleep.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      calls.push(new URL(String(input), 'http://localhost').pathname);
      const screen = screens.length > 1 ? screens.shift() : screens[0];
      return new Response(JSON.stringify(status(screen ?? null, 10)), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('lobby-device adapter', () => {
  it('reads the screen the page already polled, by device id', () => {
    qc.setQueryData(kioskKeys.status('s1', 'd1'), status('paused', 5));
    expect(adapter.read(qc, scope)).toEqual([
      { id: 'd1', sessionId: 's1', screen: 'paused', at: 5 },
    ]);
  });

  it('sees nothing before the page has loaded, and ignores other kiosk queries', async () => {
    qc.setQueryData(kioskKeys.intent('s1', 'd1'), { paused: true, at: 1 });
    expect(adapter.read(qc, scope)).toEqual([]);
    expect(await adapter.refresh(qc, scope)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('refreshes from the status route and keeps the newer report', async () => {
    qc.setQueryData(kioskKeys.status('s1', 'd1'), status('paused', 5));
    screens = ['home'];
    const rows = await adapter.refresh(qc, scope);
    expect(calls).toEqual(['/api/v1/scanning-sessions/s1/devices/d1/kiosk-status']);
    expect(rows).toEqual([{ id: 'd1', sessionId: 's1', screen: 'home', at: 10 }]);
    expect(adapter.read(qc, scope).map((r) => r.screen)).toEqual(['home']);
  });

  it('asks again while the screen lags behind a Pause', async () => {
    qc.setQueryData(kioskKeys.status('s1', 'd1'), status('home', 5));
    qc.setQueryData(kioskKeys.intent('s1', 'd1'), { paused: true, at: 6 });
    screens = ['home', 'home', 'paused'];
    const rows = await adapter.refresh(qc, scope);
    expect(rows[0]?.screen).toBe('paused');
    expect(calls).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('gives up after a few tries and never loops', async () => {
    qc.setQueryData(kioskKeys.status('s1', 'd1'), status('home', 5));
    qc.setQueryData(kioskKeys.intent('s1', 'd1'), { paused: true, at: 6 });
    screens = ['home'];
    const rows = await adapter.refresh(qc, scope);
    expect(rows[0]?.screen).toBe('home');
    expect(calls).toHaveLength(LAG_TRIES);
  });

  it('does not wait when there is no intent', async () => {
    qc.setQueryData(kioskKeys.status('s1', 'd1'), status('home', 5));
    await adapter.refresh(qc, scope);
    expect(sleep).not.toHaveBeenCalled();
  });
});
