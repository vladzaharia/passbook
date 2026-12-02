import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureOutcome } from '../../machine/fixture-data.test-support.ts';
import { PASS, setup } from './workspace.test-support.tsx';

const originals = {
  matchMedia: Object.getOwnPropertyDescriptor(window, 'matchMedia'),
  mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
};
function restore(target: object, key: string, saved: PropertyDescriptor | undefined) {
  if (saved) Object.defineProperty(target, key, saved);
  else Reflect.deleteProperty(target, key);
}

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

const box = () => screen.getByRole('searchbox') as HTMLInputElement;
const checkIn = (over: object = {}) => ({
  id: 'in',
  label: 'Check in',
  kind: 'check_in',
  available: true,
  lock: null,
  reason: null,
  amount: null,
  confirm: false,
  confirmAbove: null,
  cooldownRemainingMs: null,
  armable: null,
  rewardLabel: null,
  ...over,
});
const row = (passId: string, title: string, over: object = {}) => ({
  passId,
  title,
  subtitle: null,
  templateName: 'Member',
  status: 'active' as const,
  maskedEmail: null,
  photoUrl: null,
  doorState: null,
  lastScanAt: null,
  ...over,
});

/**
 * The rows are in the DOM before the effect that highlights the first one has run. A record opened
 * from search before then is closed by that late highlight, so let the effects run first.
 */
async function results() {
  await screen.findAllByTestId('op-result');
  await act(async () => {});
}

async function search(q: string) {
  fireEvent.change(box(), { target: { value: q } });
  await results();
}

afterEach(() => {
  vi.restoreAllMocks();
  restore(window, 'matchMedia', originals.matchMedia);
  restore(navigator, 'mediaDevices', originals.mediaDevices);
});

describe('touch command field', () => {
  it('is a search box with the search keyboard, and Clear keeps focus', async () => {
    touch();
    setup();
    expect(box()).toHaveAttribute('inputmode', 'search');
    expect(box()).toHaveAttribute('enterkeyhint', 'search');
    expect(box()).toHaveAttribute('autocapitalize', 'none');
    expect(box()).toHaveAttribute('autocorrect', 'off');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    fireEvent.change(box(), { target: { value: 'mar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
  });

  it('123 shows the keypad in place of the list, and ABC brings the letters back', async () => {
    touch();
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(screen.getByTestId('scan-keypad')).toBeInTheDocument();
    expect(box()).toHaveAttribute('inputmode', 'none');
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    expect(box().value).toBe('4');
    fireEvent.click(
      within(screen.getByTestId('scan-keypad')).getByRole('button', { name: 'Letters' }),
    );
    expect(screen.queryByTestId('scan-keypad')).toBeNull();
    expect(document.activeElement).toBe(box());
  });

  it('puts the result count in the tab row, not in a line of its own', async () => {
    touch();
    setup();
    await search('mar');
    expect(document.querySelector('.op-tabs-status')).toHaveTextContent('2 results');
    expect(document.querySelector('.op-list-head')).toBeNull();
  });

  it('a pointerdown outside the field and results dismisses the keyboard; one inside does not', async () => {
    touch();
    setup();
    await search('mar');
    box().focus();
    fireEvent.pointerDown(screen.getAllByTestId('op-result')[0] as HTMLElement);
    expect(document.activeElement).toBe(box());
    fireEvent.pointerDown(document.body);
    expect(document.activeElement).not.toBe(box());
  });
});

/** Runs `act` the moment the first row is in the DOM, before its effects have run. */
function onFirstRow(act: () => void) {
  const seen = new MutationObserver(() => {
    if (!document.querySelector('[data-testid="op-result"]')) return;
    seen.disconnect();
    act();
  });
  seen.observe(document.body, { childList: true, subtree: true });
}

describe('an early open', () => {
  // No effect flush: the rows are in the DOM before the first one is highlighted.
  it('a tap on the first result opens it', async () => {
    touch();
    const { resolve } = setup();
    onFirstRow(() => fireEvent.click(document.querySelector('.op-row-main') as HTMLElement));
    fireEvent.change(box(), { target: { value: 'okafor' } });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
  });

  it('Enter on the one result opens it', async () => {
    touch();
    const { resolve } = setup();
    box().focus();
    onFirstRow(() => fireEvent.keyDown(box(), { key: 'Enter' }));
    fireEvent.change(box(), { target: { value: 'okafor' } });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
  });
});

describe('touch Enter', () => {
  it('opens the one result', async () => {
    touch();
    setup();
    await search('okafor');
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
  });

  it('with several results blurs the field and keeps the list', async () => {
    touch();
    setup();
    await search('mar');
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(document.activeElement).not.toBe(box());
    expect(screen.getAllByTestId('op-result')).toHaveLength(2);
  });

  it('scans a code-like query', async () => {
    touch();
    const { emitted, resolve } = setup();
    resolve.mockResolvedValue(fixtureOutcome('ready'));
    fireEvent.change(box(), { target: { value: '12345' } });
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(emitted).toEqual([{ method: 'manual', code: '12345' }]));
  });

  it('says so when a search finds no one, and scans nothing', async () => {
    touch();
    const { emitted } = setup({ lookup: async () => ({ items: [], more: false }) });
    fireEvent.change(box(), { target: { value: 'zzz' } });
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(await screen.findByText('No matches')).toBeInTheDocument();
    expect(emitted).toEqual([]);
  });

  it('ignores the Enter that ends a composition', async () => {
    touch();
    setup();
    await search('mar');
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 });
    expect(document.activeElement).toBe(box());
  });
});

describe('touch results', () => {
  const lookup = async () => ({
    items: [
      row(PASS, 'Maya Okafor'),
      row(`${PASS}1`, 'Ina In', { doorState: 'in' }),
      row(`${PASS}2`, 'Vera Void', { status: 'voided' }),
    ],
    more: false,
  });

  it('is a plain list; each checkable row has its own Check in, others show their pill', async () => {
    touch();
    setup({ lookup });
    await search('mar');
    expect(screen.getByRole('list', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Check in Maya Okafor' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check in Ina In' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check in Vera Void' })).toBeNull();
    expect(screen.getByText(/^In/, { selector: '.op-pill' })).toBeInTheDocument();
    expect(screen.getByText('Voided')).toBeInTheDocument();
  });

  it('Check in runs the primary action at once for a single pass', async () => {
    touch();
    const { checkIn: run, resolve } = setup({ lookup, card: { actions: [checkIn()] } });
    await search('mar');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check in Maya Okafor' }));
    });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]?.[1]).toBe('in');
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['locked', { actions: [checkIn({ lock: 'approval' })] }],
    ['already in', { actions: [checkIn()], door: { state: 'in' } }],
    ['a family', { actions: [checkIn()], bundle: { size: 3, checkedIn: 0, members: [] } }],
  ])('opens the record without running it when %s', async (_name, card) => {
    touch();
    const { checkIn: run, resolve } = setup({ lookup, card });
    await search('mar');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check in Maya Okafor' }));
    });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    expect(run).not.toHaveBeenCalled();
  });
});

describe('keypad when offline or paused', () => {
  it('offline, ABC is disabled and the keypad stays', async () => {
    touch();
    const { store } = setup();
    act(() => store.dispatch({ type: 'online', online: false }));
    const abc = within(await screen.findByTestId('scan-keypad')).getByRole('button', {
      name: 'Letters',
    });
    expect(abc).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(abc);
    expect(screen.getByTestId('scan-keypad')).toBeInTheDocument();
  });

  it('paused, the field and keypad are disabled', async () => {
    touch();
    const { store } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    act(() => store.dispatch({ type: 'focus', focused: false }));
    expect(box()).toHaveAttribute('aria-disabled', 'true');
    expect(box()).toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    expect(box().value).toBe('');
    expect(screen.getByRole('button', { name: '4' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Look up' })).toBeDisabled();
  });
});

describe('camera dock', () => {
  const withCamera = () => {
    touch();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      configurable: true,
    });
  };

  it('closes the camera when a result row opens', async () => {
    withCamera();
    const { runtime } = setup();
    fireEvent.change(box(), { target: { value: 'mar' } });
    await results();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(screen.getByTestId('op-camera')).toBeInTheDocument();
    fireEvent.click(document.querySelector('.op-row-main') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('op-camera')).toBeNull());
    expect(runtime.camera.stop).toHaveBeenCalled();
  });

  it('stops the camera when the dock unmounts while it is open', async () => {
    withCamera();
    const { runtime } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(runtime.camera.stop).not.toHaveBeenCalled();
    cleanup();
    expect(runtime.camera.stop).toHaveBeenCalled();
  });

  it('closes the camera when it becomes disabled', async () => {
    withCamera();
    const { runtime, store } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    act(() => store.dispatch({ type: 'camera', status: 'disabled' }));
    expect(screen.queryByTestId('op-camera')).toBeNull();
    expect(runtime.camera.stop).toHaveBeenCalled();
  });

  it('shows with a camera, and opens the camera only on a tap', async () => {
    withCamera();
    const { runtime } = setup();
    expect(screen.queryByTestId('op-camera')).toBeNull();
    expect(runtime.camera.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(screen.getByTestId('op-camera')).toBeInTheDocument();
    expect(runtime.camera.start).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('op-camera')).toBeNull();
    expect(runtime.camera.stop).toHaveBeenCalled();
  });
});
