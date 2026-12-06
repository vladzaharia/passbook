import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { states } from '../../machine/fixtures.test-support.ts';
import { setup } from './workspace.test-support.tsx';

const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const coarse = (on: boolean) =>
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: on && q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
beforeEach(() => coarse(false));
afterEach(() => {
  if (saved) Object.defineProperty(navigator, 'mediaDevices', saved);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

const wedge = (method: string) => [
  {
    id: 'a',
    at: Date.now() - 1000,
    deviceId: 'd',
    deviceName: 'Desk',
    passId: null,
    title: 'Maya Okafor',
    outcome: 'ok',
    direction: 'in',
    scanId: 's',
    reason: null,
    staff: null,
    method,
    undoable: false,
    groupSize: null,
  },
];

describe('op-base', () => {
  it('is one Search card and nothing else', () => {
    setup({ items: [] });
    const cards = document.querySelectorAll('.op-command .op-card');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.querySelector('.op-cap')?.textContent).toBe('Search');
    expect(screen.queryByTestId('op-reader')).toBeNull();
    expect(document.querySelector('.op-dock')).toBeNull();
  });
});

describe('op-reader', () => {
  it('shows the reader card, with the ready line inside it, once a reader is set up', () => {
    const { store } = setup({ items: [] });
    expect(screen.queryByTestId('op-reader')).toBeNull();
    act(() => store.dispatch({ type: 'reader', reader: { kind: 'barcode' } }));
    const card = screen.getByTestId('op-reader');
    expect(card.querySelector('.op-cap')?.textContent).toBe('Reader');
    expect(card.textContent).toContain('Ready · scan a code');
    expect(document.querySelector('.op-search-card .op-ready')).toBeNull();
    expect(document.querySelectorAll('.op-command .op-card')).toHaveLength(2);
  });

  it('is absent from history alone', () => {
    setup({ items: wedge('wedge') });
    expect(screen.queryByTestId('op-reader')).toBeNull();
  });
});

describe('op-cam', () => {
  it('shows the camera card with a camera, and opens a window in it', () => {
    coarse(true);
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      configurable: true,
    });
    setup({ items: [], state: states.camera('off') });
    expect(document.querySelectorAll('.op-command .op-card')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(screen.getByTestId('op-camera').closest('.op-command')).not.toBeNull();
  });

  it('is absent without a camera', () => {
    coarse(true);
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    setup({ items: [] });
    expect(document.querySelector('.op-dock')).toBeNull();
  });
});
