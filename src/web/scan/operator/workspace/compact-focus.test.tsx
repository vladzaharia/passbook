import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureInput } from '../../machine/fixture-data.test-support.ts';
import { field, ID, key, NOW, PASS, setup } from './workspace.test-support.tsx';

const originals = {
  matchMedia: Object.getOwnPropertyDescriptor(window, 'matchMedia'),
  innerWidth: window.innerWidth,
};
/** The Console's measured width: the observer reports it, the viewport is never read. */
let size = 820;
let watchers: Array<(entries: unknown[]) => void> = [];
const pending = new Map<number, FrameRequestCallback>();
let frameId = 0;

function pointer(coarse: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: coarse && q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
}
const entry = () => ({ contentRect: { width: size, height: 800 } });
const resize = (width: number) =>
  act(() => {
    size = width;
    for (const w of watchers) w([entry()]);
  });
/** Runs the queued animation frames, `n` rounds: frames a frame asks for run in the next round. */
const frames = (n = 4) =>
  act(() => {
    for (let i = 0; i < n; i += 1) {
      for (const id of [...pending.keys()]) {
        const cb = pending.get(id);
        pending.delete(id);
        cb?.(0);
      }
    }
  });
const app = () => screen.getByTestId('operator-workspace');
const rowButton = () => screen.findByTestId('op-activity-row');
const twoRows = () => {
  const one = {
    id: ID,
    at: NOW - 60_000,
    deviceId: ID,
    deviceName: 'Front desk',
    passId: PASS,
    title: 'Maya Okafor',
    outcome: 'ok',
    direction: 'in',
    scanId: ID,
    reason: null,
    staff: null,
    method: 'wedge',
    undoable: false,
    groupSize: null,
  };
  return [one, { ...one, id: `${ID}2`, scanId: `${ID}2`, passId: `${PASS}1`, title: 'Mara Lopez' }];
};

beforeEach(() => {
  size = 820;
  window.innerWidth = 1400;
  pointer(false);
  watchers = [];
  pending.clear();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    frameId += 1;
    pending.set(frameId, cb);
    return frameId;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void pending.delete(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      cb: (entries: unknown[]) => void;
      constructor(cb: (entries: unknown[]) => void) {
        this.cb = cb;
        watchers.push(cb);
      }
      observe() {
        this.cb([entry()]);
      }
      disconnect() {}
    },
  );
});
afterEach(async () => {
  await frames();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.innerWidth = originals.innerWidth;
  if (originals.matchMedia) Object.defineProperty(window, 'matchMedia', originals.matchMedia);
});

describe('compact: Back and focus', () => {
  it('Back returns focus to the row that opened the record', async () => {
    setup();
    const opener = await rowButton();
    opener.focus();
    fireEvent.click(opener);
    const back = await screen.findByRole('button', { name: 'Back' });
    await frames();
    expect(document.activeElement).toHaveAttribute('data-operator-heading');
    fireEvent.click(back);
    await frames();
    expect(app()).toHaveAttribute('data-record', 'closed');
    expect(document.activeElement).toBe(await rowButton());
  });

  it('Esc in the record does the same as Back', async () => {
    setup();
    fireEvent.click(await rowButton());
    await screen.findByRole('button', { name: 'Back' });
    await frames();
    key(document.activeElement as HTMLElement, { key: 'Escape', code: 'Escape' });
    await frames();
    expect(app()).toHaveAttribute('data-record', 'closed');
    expect(document.activeElement).toBe(await rowButton());
  });

  it('Esc from the field goes to the person, a second Esc is Back', async () => {
    setup();
    fireEvent.click(await rowButton());
    await screen.findByRole('button', { name: 'Back' });
    field().focus();
    key(field(), { key: 'Escape', code: 'Escape' });
    expect(document.activeElement).toHaveAttribute('data-operator-heading');
    key(document.activeElement as HTMLElement, { key: 'Escape', code: 'Escape' });
    await frames();
    expect(app()).toHaveAttribute('data-record', 'closed');
  });

  it('typing a query puts the list in front over an open record', async () => {
    setup();
    fireEvent.click(await rowButton());
    await screen.findByRole('button', { name: 'Back' });
    field().focus();
    fireEvent.change(field(), { target: { value: 'mar' } });
    expect(app()).toHaveAttribute('data-record', 'closed');
  });

  it('a list key from the record puts focus in the field, not on the body', async () => {
    setup();
    fireEvent.click(await rowButton());
    await screen.findByRole('button', { name: 'Back' });
    await frames();
    key(document.activeElement as HTMLElement, { key: '1', code: 'Digit1', altKey: true });
    await frames();
    expect(app()).toHaveAttribute('data-record', 'closed');
    expect(document.activeElement).toBe(field());
  });

  it('Esc in a card over an open record closes the record', async () => {
    setup({ scanCard: <h2 tabIndex={-1}>Paused</h2> });
    fireEvent.click(await rowButton());
    await frames();
    key(field(), { key: '1', code: 'Digit1', altKey: true });
    const card = screen.getByRole('heading', { name: 'Paused' });
    card.focus();
    expect(await rowButton()).toHaveAttribute('aria-current');
    key(card, { key: 'Escape', code: 'Escape' });
    await frames();
    expect(await rowButton()).not.toHaveAttribute('aria-current');
  });

  it('arrowing through results reads no preview', async () => {
    const { resolve } = setup();
    field().focus();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await screen.findAllByRole('option');
    key(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    key(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.querySelector('[data-source="preview"]')).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('compact: touch Back', () => {
  it('returns to the tapped row, which a tap does not focus', async () => {
    pointer(true);
    setup({ items: twoRows() });
    const [, second] = await screen.findAllByTestId('op-activity-row');
    fireEvent.click(second as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await frames();
    expect(document.activeElement).toBe(screen.getAllByTestId('op-activity-row')[1]);
  });

  it('returns to the tapped search result', async () => {
    pointer(true);
    setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    const [, second] = await screen.findAllByTestId('op-result');
    fireEvent.click(second?.querySelector('.op-row-main') as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await frames();
    const rows = screen.getAllByTestId('op-result');
    expect(document.activeElement).toBe(rows[1]?.querySelector('.op-row-main'));
  });
});

describe('compact: a live scan', () => {
  it('renders the record body without a list-key warning', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { store } = setup();
    act(() => store.dispatch({ type: 'read', input: fixtureInput() }));
    await frames();
    expect(error.mock.calls.filter((c) => String(c[0]).includes('unique "key"'))).toEqual([]);
  });

  it('brings the person in front and leaves the field focused', async () => {
    const { store } = setup();
    field().focus();
    expect(app()).toHaveAttribute('data-record', 'closed');
    act(() => store.dispatch({ type: 'read', input: fixtureInput() }));
    await frames();
    expect(app()).toHaveAttribute('data-record', 'open');
    expect(document.activeElement).toBe(field());
  });

  it('moves focus off a covered list row to the heading', async () => {
    const { store } = setup();
    (await rowButton()).focus();
    act(() => store.dispatch({ type: 'read', input: fixtureInput() }));
    const heading = await screen.findByRole('heading', { name: 'Anna Popescu' });
    await frames();
    expect(document.activeElement).toBe(heading);
  });

  it('ending without a close puts focus from its heading in the field', async () => {
    const { store } = setup();
    act(() => store.dispatch({ type: 'read', input: fixtureInput() }));
    const heading = await screen.findByRole('heading', { name: 'Anna Popescu' });
    await frames();
    expect(document.activeElement).toBe(heading);
    act(() => store.dispatch({ type: 'dismiss' }));
    await frames();
    expect(app()).toHaveAttribute('data-record', 'closed');
    expect(document.activeElement).toBe(field());
  });
});

describe('crossing 1024 with a record open', () => {
  it('keeps the same elements, the note draft and the focus', async () => {
    setup({ desk: true });
    fireEvent.click(await rowButton());
    await screen.findByRole('button', { name: 'Back' });
    resize(820);
    const pane = document.querySelector('[data-operator-record]');
    await waitFor(() => expect(document.querySelector('[data-operator-heading]')).not.toBeNull());
    const heading = document.querySelector('[data-operator-heading]') as HTMLElement;
    heading.focus();
    key(heading, { key: 'n', code: 'KeyN' });
    const note = (await screen.findByLabelText('Note')) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: 'half typed' } });
    note.focus();
    resize(1100);
    await waitFor(() => expect(app()).toHaveAttribute('data-tier', 'split'));
    expect(document.querySelector('[data-operator-record]')).toBe(pane);
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note.value).toBe('half typed');
    expect(document.activeElement).toBe(note);
    resize(820);
    await waitFor(() => expect(app()).toHaveAttribute('data-tier', 'compact'));
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note.value).toBe('half typed');
    expect(document.activeElement).toBe(note);
  });

  it('keeps the query', async () => {
    setup();
    fireEvent.change(field(), { target: { value: 'okafor' } });
    resize(1100);
    await waitFor(() => expect(app()).toHaveAttribute('data-tier', 'split'));
    expect(field().value).toBe('okafor');
  });
});

describe('touch', () => {
  it('shows no keys-mode preview card for the highlighted result', async () => {
    pointer(true);
    size = 1180;
    setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await screen.findAllByTestId('op-result');
    await frames();
    expect(document.querySelector('[data-source="preview"]')).toBeNull();
  });

  it('keys mode shows it at the same width', async () => {
    size = 1180;
    setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(document.querySelector('[data-source="preview"]')).not.toBeNull());
  });
});
