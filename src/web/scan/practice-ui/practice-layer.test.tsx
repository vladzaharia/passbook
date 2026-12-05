import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { initialState } from '../machine/initial-state.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { usePracticeLayer } from './practice-layer.tsx';

const session = (mode: 'live' | 'test', staff = 'a') =>
  ({ scanner: { mode }, staff: { id: staff } }) as unknown as ScanSession;

describe('usePracticeLayer on a Live session', () => {
  it('settles after a bounded number of renders and keeps the store idle', async () => {
    const api = { request: vi.fn().mockResolvedValue([]) } as unknown as ScanApi;
    const s = initialState(0);
    const store = createMemoryKeyValue();
    const now = () => 0;
    let renders = 0;
    const { result, rerender } = renderHook(
      ({ staff }) => {
        renders++;
        return usePracticeLayer({ api, session: session('live', staff), s, now, store });
      },
      { initialProps: { staff: 'a' } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    const settled = renders;
    expect(settled).toBeLessThan(8);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(renders).toBe(settled);
    expect(result.current.coach).toBeNull();
    expect(result.current.chip).toBeNull();
    rerender({ staff: 'b' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(renders).toBeLessThan(settled + 8);
  });
});
