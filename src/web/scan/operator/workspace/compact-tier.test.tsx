import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setup } from './workspace.test-support.tsx';

const originals = {
  matchMedia: Object.getOwnPropertyDescriptor(window, 'matchMedia'),
  mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
  innerWidth: window.innerWidth,
};

function touch() {
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
}
/** The Console's own width, as the observer reports it; the viewport says something else. */
let size = 800;
const at = (width: number) => {
  size = width;
  window.innerWidth = 1400;
};
const app = () => screen.getByTestId('operator-workspace');

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      cb: (entries: unknown[]) => void;
      constructor(cb: (entries: unknown[]) => void) {
        this.cb = cb;
      }
      observe() {
        this.cb([{ contentRect: { width: size, height: 800 } }]);
      }
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.innerWidth = originals.innerWidth;
  for (const [target, key, saved] of [
    [window, 'matchMedia', originals.matchMedia],
    [navigator, 'mediaDevices', originals.mediaDevices],
  ] as const) {
    if (saved) Object.defineProperty(target, key, saved);
    else Reflect.deleteProperty(target, key);
  }
});

describe('compact tier', () => {
  it('marks the tier and keeps the list in front until a record opens', () => {
    at(800);
    setup();
    expect(app()).toHaveAttribute('data-tier', 'compact');
    expect(app()).toHaveAttribute('data-record', 'closed');
    expect(document.querySelector('.op-record-pane')).toHaveAttribute('inert');
    expect(document.querySelector('.op-panel')).not.toHaveAttribute('inert');
  });

  it('mounts at the measured tier in a region narrower than the viewport, moving no focus', () => {
    const queued: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => queued.push(cb));
    at(800);
    window.innerWidth = 1100;
    touch();
    setup();
    expect(app()).toHaveAttribute('data-tier', 'compact');
    act(() => {
      for (let i = 0; i < 4; i += 1) for (const cb of queued.splice(0)) cb(0);
    });
    expect(document.activeElement).toBe(document.body);
  });

  it('puts the record in front, inert behind, with a Back that returns', async () => {
    at(800);
    setup();
    fireEvent.click(await screen.findByTestId('op-activity-row'));
    await screen.findByRole('button', { name: 'Back' });
    expect(app()).toHaveAttribute('data-record', 'open');
    expect(document.querySelector('.op-panel')).toHaveAttribute('inert');
    expect(document.querySelector('.op-tabs')).toHaveAttribute('inert');
    expect(document.querySelector('.op-record-pane')).not.toHaveAttribute('inert');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await new Promise((r) => requestAnimationFrame(r));
    });
    await waitFor(() => expect(app()).toHaveAttribute('data-record', 'closed'));
    expect(document.querySelector('.op-panel')).not.toHaveAttribute('inert');
  });

  it('opens the camera from the field, over the record pane, in touch', () => {
    at(800);
    touch();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      configurable: true,
    });
    setup();
    expect(document.querySelector('.op-dock')).toBeNull();
    const button = screen.getByRole('button', { name: 'Camera' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(screen.getByTestId('op-camera')).toBeInTheDocument();
    expect(app()).toHaveAttribute('data-record', 'open');
    expect(screen.getByRole('button', { name: 'Camera' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the dock and no Back at the split tier', () => {
    at(1100);
    touch();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      configurable: true,
    });
    setup();
    expect(app()).toHaveAttribute('data-tier', 'split');
    expect(document.querySelector('.op-dock')).not.toBeNull();
    expect(document.querySelector('.op-record-pane')).not.toHaveAttribute('inert');
  });
});
