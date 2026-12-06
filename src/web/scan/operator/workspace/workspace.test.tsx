import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureInput } from '../../machine/fixture-data.test-support.ts';
import { states } from '../../machine/fixtures.test-support.ts';
import { field, key, setup } from './workspace.test-support.tsx';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    configurable: true,
  });
});
afterEach(() => vi.restoreAllMocks());

describe('the workspace with no inputs', () => {
  it('shows the Search field alone: no camera, reticle, reader line or waiting chrome', async () => {
    setup({ items: [] });
    expect(document.querySelector('search.op-command')).not.toBeNull();
    expect(field().getAttribute('placeholder')).toBe('Name, email or code');
    expect(screen.queryByTestId('op-camera')).toBeNull();
    expect(screen.queryByRole('button', { name: /camera/i })).toBeNull();
    expect(document.querySelector('.scan-reticle, [data-reticle], .scan-cam')).toBeNull();
    expect(document.querySelector('.op-ready')).toBeNull();
    expect(screen.queryByText(/ready to scan|click to scan|waiting for scanner/i)).toBeNull();
  });

  it('a typed code runs the check', async () => {
    const { resolve } = setup({ items: [] });
    fireEvent.change(field(), { target: { value: 'ABCD2345' } });
    key(field(), { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
  });
});

const wedgeHistory = [
  {
    id: 'h1',
    at: Date.now() - 60_000,
    deviceId: 'd1',
    deviceName: 'Front desk',
    passId: 'p1',
    title: 'Maya Okafor',
    outcome: 'ok',
    direction: 'in',
    scanId: 's1',
    reason: null,
    staff: null,
    method: 'wedge',
    undoable: false,
    groupSize: null,
  },
];

describe('the ready line', () => {
  it('earlier wedge history alone does not show it', async () => {
    setup({ items: wedgeHistory });
    await screen.findByTestId('op-activity-row');
    expect(document.querySelector('.op-ready')).toBeNull();
  });

  it('appears once a wedge read happens in this session', () => {
    const { store } = setup({ items: [] });
    expect(document.querySelector('.op-ready')).toBeNull();
    act(() => store.dispatch({ type: 'read', input: fixtureInput({ method: 'wedge' }) }));
    expect(document.querySelector('.op-ready')).not.toBeNull();
  });

  it('shows when offline, even with no inputs', () => {
    const { store } = setup({ items: [] });
    act(() => store.dispatch({ type: 'online', online: false }));
    const line = document.querySelector('.op-ready');
    expect(line?.getAttribute('data-state')).toBe('offline');
  });

  it('a camera-capable Operator still gets the camera button', () => {
    const matchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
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
    try {
      setup({ items: [], state: states.camera('off') });
      expect(screen.getByRole('button', { name: 'Camera' })).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, 'mediaDevices');
      if (matchMedia) Object.defineProperty(window, 'matchMedia', matchMedia);
    }
  });
});

describe('the workspace', () => {
  it('search keeps working after an early Enter (H2)', async () => {
    const { lookup, resolve } = setup();
    fireEvent.change(field(), { target: { value: 'okafor' } });
    // Enter before the 250 ms debounce: the lookup hook resolves, finds one hit and picks it.
    key(field(), { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    // The single hit opens as a record, and the lookup is not left holding a pick.
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    lookup.mockClear();
    fireEvent.change(field(), { target: { value: 'lopez' } });
    await waitFor(() => expect(lookup).toHaveBeenCalledWith({ q: 'lopez' }, expect.anything()), {
      timeout: 2000,
    });
  });

  it('shows the search keys once, in the status bar, not again under the field', async () => {
    setup();
    field().focus();
    fireEvent.change(field(), { target: { value: 'ok' } });
    await waitFor(() => expect(screen.getAllByText('Move').length).toBeGreaterThan(0));
    expect(screen.queryByText(/to move/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Move')).toHaveLength(1);
  });

  it('a short wrong code and Enter says nothing matched, and search still works (H2)', async () => {
    const { lookup } = setup();
    fireEvent.change(field(), { target: { value: 'zz' } });
    key(field(), { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(screen.getByText('No matches')).toBeInTheDocument());
    fireEvent.change(field(), { target: { value: 'okafor' } });
    await waitFor(() => expect(lookup).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('previewing hits asks the server nothing; opening one does (M5)', async () => {
    const { lookup, resolve } = setup();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await waitFor(() => expect(screen.getAllByTestId('op-result')).toHaveLength(2), {
      timeout: 2000,
    });
    // An effect highlights the first hit after the rows render, and overwrites an earlier move.
    await waitFor(
      () => expect(screen.getByText('Maya Okafor', { selector: 'h2' })).toBeInTheDocument(),
      { timeout: 45_000 },
    );
    key(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    // Opening the record preview renders the whole workspace; under v8 coverage that passed the
    // global 10 s window. A passing test never waits this long.
    await waitFor(
      () => expect(screen.getByText('Mara Lopez', { selector: 'h2' })).toBeInTheDocument(),
      { timeout: 45_000 },
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(lookup).toHaveBeenCalledTimes(1);
    key(field(), { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
  });

  it('Esc returns focus to the row that opened the record (M7)', async () => {
    setup();
    const rowButton = await screen.findByTestId('op-activity-row');
    rowButton.focus();
    fireEvent.click(rowButton);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
      await new Promise((r) => requestAnimationFrame(r));
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('op-activity-row')));
  });

  it('holds a result until it is closed (M8)', () => {
    const { store } = setup();
    expect(store.getSnapshot().state.prefs.holdResults).toBe(true);
  });

  it('a scan landing while the field has focus leaves the focus in the field (M9)', async () => {
    const { store } = setup();
    field().focus();
    act(() => store.dispatch({ type: 'read', input: fixtureInput() }));
    await act(async () => {
      for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
    });
    expect(document.activeElement).toBe(field());
  });

  it('announces politely, even a refusal (M6)', () => {
    setup();
    const region = document.querySelector('[aria-live]');
    expect(region?.getAttribute('aria-live')).toBe('polite');
  });

  it('the listbox is only referenced while it exists (L12)', async () => {
    setup();
    expect(field().getAttribute('aria-controls')).toBeNull();
    fireEvent.change(field(), { target: { value: 'mar' } });
    await waitFor(() => expect(field().getAttribute('aria-controls')).toBe('op-results'));
  });

  it('losing focus shows no paused card and one line; the loop resumes by itself (blur)', async () => {
    const { store, resume } = setup({ state: states.paused('hidden') });
    act(() => store.dispatch({ type: 'reader', reader: { kind: 'barcode' } }));
    expect(screen.queryByText('Paused')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Close/ })).toBeNull();
    expect(resume).toHaveBeenCalled();
    act(() => store.dispatch({ type: 'focus', focused: false }));
    const line = screen.getByText('Click to scan').closest('.op-ready');
    expect(line?.getAttribute('data-state')).toBe('blurred');
    expect(line?.textContent).toBe('Click to scan');
    expect(screen.queryByText('Ready · scan a code')).toBeNull();
    act(() => store.dispatch({ type: 'focus', focused: true }));
    expect(screen.getByText('Ready · scan a code').closest('.op-ready')?.textContent).toBe(
      'Ready · scan a code',
    );
  });

  it('a click on the console puts the cursor back in the field', () => {
    const { store } = setup();
    act(() => store.dispatch({ type: 'focus', focused: false }));
    fireEvent.pointerDown(screen.getByTestId('operator-workspace'));
    expect(document.activeElement).toBe(field());
  });

  it('a real pause (camera lost) still shows its card, with no Close', () => {
    setup({ state: states.paused('camera_lost'), scanCard: <p>Camera lost</p> });
    expect(screen.getByText('Camera lost')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Close/ })).toBeNull();
  });
});
