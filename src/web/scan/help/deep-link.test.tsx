import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { helpIdOfSearch } from './deep-link.ts';
import { req } from './help-store.test-support.ts';
import { useRequesterHelp } from './use-requester.ts';

describe('helpIdOfSearch', () => {
  it('reads a plain id and refuses anything else', () => {
    expect(helpIdOfSearch('?help=h1')).toBe('h1');
    expect(helpIdOfSearch('?help=')).toBeNull();
    expect(helpIdOfSearch('?help=a%2Fb')).toBeNull();
    expect(helpIdOfSearch('')).toBeNull();
  });
});

function setup() {
  const api = {
    cancelHelp: vi.fn(),
    listHelp: vi.fn(async () => ({ items: [] })),
    helpDetail: vi.fn(async () => ({ request: req({ id: 'h9' }), card: {} })),
  } as unknown as ScanApi;
  const hub = { up: true, connect: vi.fn(() => ({ close: vi.fn() })) };
  const hook = renderHook(() =>
    useRequesterHelp({
      api,
      hub: hub as never,
      enabled: true,
      holdKey: 'a',
      raise: () => null,
      alerts: 'ring',
      onDone: vi.fn(),
    }),
  );
  return { api, hook };
}

describe('help deep link opens the request in the tray', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(2000);
  });
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
  });

  it('on /scan?help=<id>: reads it, shows it, strips the param', async () => {
    window.history.replaceState(null, '', '/scan?help=h9');
    const { api, hook } = setup();
    await act(async () => {});
    expect(api.helpDetail).toHaveBeenCalledWith('h9', {});
    expect(hook.result.current.stage.s).toBe('waiting');
    expect(window.location.search).toBe('');
  });

  it('on the scan-help-open message from the service worker', async () => {
    const sw = new EventTarget();
    vi.stubGlobal('navigator', { ...navigator, serviceWorker: sw });
    const { api, hook } = setup();
    expect(hook.result.current.stage.s).toBe('idle');
    await act(async () => {
      sw.dispatchEvent(new MessageEvent('message', { data: { type: 'scan-help-open', id: 'h9' } }));
    });
    expect(api.helpDetail).toHaveBeenCalledWith('h9', {});
    expect(hook.result.current.stage.s).toBe('waiting');
    vi.unstubAllGlobals();
  });

  it('a viewed request is not cancelled when the hold changes', async () => {
    window.history.replaceState(null, '', '/scan?help=h9');
    const { api, hook } = setup();
    await act(async () => {});
    hook.unmount();
    expect(api.cancelHelp).not.toHaveBeenCalled();
  });
});
