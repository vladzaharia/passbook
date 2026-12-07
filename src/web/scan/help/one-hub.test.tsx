import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { fixtureState } from '../machine/fixtures.test-support.ts';
import { useHub } from '../operator/floor/use-hub.ts';
import { useCallManager } from './use-call-manager.ts';
import { useHoldHelp } from './use-hold-help.ts';

const sockets = vi.hoisted(() => ({ opened: 0 }));
vi.mock('../enroll/device-socket.ts', () => ({
  deviceSocketUrl: () => 'ws://hub',
  connectDeviceSocket: () => {
    sockets.opened += 1;
    return { close: vi.fn() };
  },
}));

describe('one hub per device', () => {
  beforeEach(() => {
    sockets.opened = 0;
  });

  it('the hold help and the Call manager share one socket and one store', () => {
    const api = {
      listHelp: vi.fn(async () => ({ items: [] })),
      helpDetail: vi.fn(),
    } as unknown as ScanApi;
    const { result } = renderHook(() => {
      const hub = useHub(true);
      const { help } = useHoldHelp(
        fixtureState(),
        sessionFixture({ state: 'ready', approvals: true, help: { available: true } }),
        api,
        vi.fn(),
        hub,
      );
      return { help, handle: useCallManager(help) };
    });
    expect(sockets.opened).toBe(1);
    expect(result.current.handle.status).toBe('idle');
  });
});
