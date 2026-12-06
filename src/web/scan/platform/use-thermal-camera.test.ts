import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ThermalState } from '../../../shared/contracts/native-device-mode.ts';
import { useThermalCamera } from './use-thermal-camera.ts';

function setup() {
  const camera = { start: vi.fn(), stop: vi.fn() };
  const setStatus = vi.fn();
  const view = renderHook(
    ({ heat }: { heat: ThermalState }) => useThermalCamera(heat, camera, setStatus),
    { initialProps: { heat: 'nominal' as ThermalState } },
  );
  return { camera, view };
}

describe('useThermalCamera', () => {
  it('stops the camera on the transition into off, once', () => {
    const { camera, view } = setup();
    view.rerender({ heat: 'slow' });
    expect(camera.stop).not.toHaveBeenCalled();
    view.rerender({ heat: 'off' });
    expect(camera.stop).toHaveBeenCalledTimes(1);
    expect(view.result.current.held).toBe(true);
    view.rerender({ heat: 'off' });
    expect(camera.stop).toHaveBeenCalledTimes(1);
  });

  it('does not restart when the phone cools', () => {
    const { camera, view } = setup();
    view.rerender({ heat: 'off' });
    view.rerender({ heat: 'slow' });
    view.rerender({ heat: 'nominal' });
    expect(camera.start).not.toHaveBeenCalled();
    expect(view.result.current.held).toBe(true);
  });

  it('lets staff turn it on and does not stop it again while still off', () => {
    const { camera, view } = setup();
    view.rerender({ heat: 'off' });
    act(() => view.result.current.turnOn());
    expect(camera.start).toHaveBeenCalledTimes(1);
    expect(view.result.current.held).toBe(false);
    view.rerender({ heat: 'off' });
    expect(camera.stop).toHaveBeenCalledTimes(1);
    view.rerender({ heat: 'slow' });
    view.rerender({ heat: 'off' });
    expect(camera.stop).toHaveBeenCalledTimes(2);
  });
});
