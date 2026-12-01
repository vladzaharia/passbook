import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureInput } from '../../machine/fixture-data.test-support.ts';
import { field, key, setup } from './workspace.test-support.tsx';

const originals = {
  matchMedia: Object.getOwnPropertyDescriptor(window, 'matchMedia'),
  innerWidth: window.innerWidth,
};
let watchers: Array<(entries: unknown[]) => void> = [];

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
const resize = (width: number) =>
  act(() => {
    for (const w of watchers) w([{ contentRect: { width, height: 800 } }]);
  });
const frames = () =>
  act(async () => {
    for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
  });
const app = () => screen.getByTestId('operator-workspace');
const rowButton = () => screen.findByTestId('op-activity-row');

beforeEach(() => {
  window.innerWidth = 820;
  pointer(false);
  watchers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: (entries: unknown[]) => void) {
        watchers.push(cb);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(async () => {
  // A record's heading focus waits a frame: let it land before the next test's field exists.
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
    expect(document.activeElement).not.toBe(document.body);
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
    await frames();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest('[inert]')).toBeNull();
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
    window.innerWidth = 1180;
    setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await screen.findAllByTestId('op-result');
    await frames();
    expect(document.querySelector('[data-source="preview"]')).toBeNull();
  });

  it('keys mode shows it at the same width', async () => {
    window.innerWidth = 1180;
    setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(document.querySelector('[data-source="preview"]')).not.toBeNull());
  });
});
