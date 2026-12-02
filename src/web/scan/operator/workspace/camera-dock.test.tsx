import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { states } from '../../machine/fixtures.test-support.ts';
import { setup } from './workspace.test-support.tsx';

const originals = {
  matchMedia: Object.getOwnPropertyDescriptor(window, 'matchMedia'),
  mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
};
afterEach(() => {
  for (const [target, key, saved] of [
    [window, 'matchMedia', originals.matchMedia],
    [navigator, 'mediaDevices', originals.mediaDevices],
  ] as const) {
    if (saved) Object.defineProperty(target, key, saved);
    else Reflect.deleteProperty(target, key);
  }
});

function touchWithCamera() {
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true,
  });
}

/** The Console with its camera off, and a resume that runs the real machine. */
function offConsole() {
  touchWithCamera();
  const t = setup({ state: states.camera('off') });
  t.resume.mockImplementation(() => t.store.dispatch({ type: 'resume' }));
  return t;
}

describe('console camera', () => {
  it('stays off when the loop resumes after the window comes back', () => {
    const { store, calls, runtime } = offConsole();
    act(() => store.dispatch({ type: 'visible', visible: false }));
    expect(store.getSnapshot().state.loop.s).toBe('ready');
    expect(store.getSnapshot().state.camera).toBe('off');
    expect(calls).not.toContain('camera.start');
    expect(runtime.camera.start).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Camera' })).toBeInTheDocument();
  });

  it('restarts after the window comes back when it was open', () => {
    const { store, calls } = offConsole();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    act(() => store.dispatch({ type: 'visible', visible: false }));
    expect(calls).toContain('camera.start');
  });

  it('stops a camera it did not open', () => {
    const { store, runtime } = offConsole();
    act(() => store.dispatch({ type: 'camera', status: 'starting' }));
    expect(runtime.camera.stop).toHaveBeenCalled();
    expect(store.getSnapshot().state.camera).toBe('off');
    expect(screen.queryByTestId('op-camera')).toBeNull();
  });
});
