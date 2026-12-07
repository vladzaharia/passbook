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

describe('op-linked', () => {
  const linked = [
    { id: 'sc1', name: 'Front door scanner', role: 'scanner' as const, online: true },
  ];
  const scan = (deviceId: string) => ({
    ...wedge('camera')[0],
    deviceId,
    deviceName: 'Front door scanner',
    title: 'Priya Shah',
  });

  it('shows the last scan of each linked Scanner, beside the Search card', async () => {
    setup({ items: [scan('sc1'), scan('other')], linked });
    const strip = await screen.findByTestId('op-linked');
    expect(strip.textContent).toContain('Front door scanner');
    expect(strip.textContent).toContain('Priya Shah');
    expect(strip.querySelectorAll('.op-linked-row')).toHaveLength(1);
    expect(document.querySelectorAll('.op-command .op-card')).toHaveLength(1);
  });

  it('names a linked Scanner that has not scanned yet', () => {
    setup({ items: [], linked });
    expect(screen.getByTestId('op-linked').textContent).toContain('No scans yet');
  });

  it('shows a last scan older than the newest feed items', () => {
    const others = Array.from({ length: 20 }, (_, i) => ({
      ...scan('other'),
      id: `o${i}`,
      at: 9000 + i,
    }));
    setup({
      items: others,
      linked: [
        {
          id: 'sc1',
          name: 'Front door scanner',
          role: 'scanner' as const,
          online: true,
          lastScan: { verdict: 'refused' as const, reason: null, at: 1000 },
        },
      ],
    });
    const strip = screen.getByTestId('op-linked');
    expect(strip.textContent).toContain('Not accepted');
    expect(strip.textContent).not.toContain('No scans yet');
    expect(strip.querySelector('.op-linked-dot')?.getAttribute('data-online')).toBe('true');
  });

  it('is absent with no link', () => {
    setup({ items: [scan('sc1')] });
    expect(screen.queryByTestId('op-linked')).toBeNull();
  });
});
