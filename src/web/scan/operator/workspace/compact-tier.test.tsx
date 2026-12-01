import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
const at = (width: number) => {
  window.innerWidth = width;
};
const app = () => screen.getByTestId('operator-workspace');

afterEach(() => {
  cleanup();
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
