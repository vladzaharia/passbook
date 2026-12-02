import { fireEvent, screen } from '@testing-library/react';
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

describe('console camera', () => {
  it('opens through the runtime tap', () => {
    touchWithCamera();
    const { runtime } = setup({ state: states.camera('off') });
    expect(runtime.tapCamera).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(runtime.tapCamera).toHaveBeenCalledOnce();
    expect(runtime.camera.start).not.toHaveBeenCalled();
  });
});
