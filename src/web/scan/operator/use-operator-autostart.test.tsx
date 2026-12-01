import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ScanAppView } from '../app.tsx';
import { loopScreen } from '../loop-screen.tsx';
import type { ScanRuntime } from '../platform/runtime.ts';
import { useOperatorAutostart } from './use-operator-autostart.ts';

const fake = () => {
  const r = { startOperator: vi.fn(), unlockAudio: vi.fn() };
  return { r, runtime: r as unknown as ScanRuntime };
};

describe('operator autostart', () => {
  it('starts on load without a gesture, once', () => {
    const { r, runtime } = fake();
    const { rerender } = renderHook(({ started }) => useOperatorAutostart(runtime, true, started), {
      initialProps: { started: false },
    });
    expect(r.startOperator).toHaveBeenCalledTimes(1);
    rerender({ started: true });
    expect(r.startOperator).toHaveBeenCalledTimes(1);
  });

  it('leaves a camera view to its Start card', () => {
    const { r, runtime } = fake();
    const { result } = renderHook(() => useOperatorAutostart(runtime, false, false));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(r.startOperator).not.toHaveBeenCalled();
    expect(r.unlockAudio).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it.each(['keydown', 'pointerdown', 'touchend'])('unlocks audio on the first %s only', (name) => {
    const { r, runtime } = fake();
    renderHook(() => useOperatorAutostart(runtime, true, true));
    window.dispatchEvent(new Event(name));
    window.dispatchEvent(new Event(name));
    expect(r.unlockAudio).toHaveBeenCalledTimes(1);
  });

  it('shows no Start card for the operator and keeps it for the camera view', () => {
    const session = {
      scanner: { name: 'Door', orgName: 'Org', mode: 'test' },
      templates: [],
      event: null,
      state: 'open',
    } as never;
    const operator = loopScreen(session, true);
    render(<ScanAppView screen={operator} />);
    expect(screen.queryByTestId('scan-start')).toBeNull();
    render(<ScanAppView screen={loopScreen(session, false)} />);
    expect(screen.getByTestId('scan-start')).toBeInTheDocument();
  });
});
