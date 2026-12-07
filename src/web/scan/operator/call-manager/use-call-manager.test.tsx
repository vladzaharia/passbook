import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanApi } from '../../api/scan-api.ts';
import { useCallManager } from './use-call-manager.ts';

const hub = { connect: vi.fn(() => ({ close: vi.fn() })), up: false } as never;

const apiWith = (raise: () => Promise<never>) =>
  ({ listHelp: async () => ({ items: [] }), raiseHelp: raise }) as unknown as ScanApi;

describe('useCallManager visibility', () => {
  it('hides for the session once a raise is refused as help-off', async () => {
    const refused = Object.assign(new Error('off'), { status: 403, code: 'HELP_FORBIDDEN' });
    const { result } = renderHook(() =>
      useCallManager({ api: apiWith(() => Promise.reject(refused)), hub, enabled: true }),
    );
    expect(result.current.visible).toBe(true);
    act(() => result.current.send());
    await waitFor(() => expect(result.current.visible).toBe(false));
  });

  it('stays visible after another failure', async () => {
    const down = Object.assign(new Error('down'), { status: 0, code: 'network' });
    const { result } = renderHook(() =>
      useCallManager({ api: apiWith(() => Promise.reject(down)), hub, enabled: true }),
    );
    act(() => result.current.send());
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.visible).toBe(true);
  });
});
