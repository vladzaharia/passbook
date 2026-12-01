import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PASS, setup } from './workspace.test-support.tsx';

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

async function search(q: string) {
  fireEvent.change(box(), { target: { value: q } });
  await screen.findAllByTestId('op-result');
}

afterEach(() => vi.restoreAllMocks());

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

describe('camera dock', () => {
  it('shows with a camera, and opens the camera only on a tap', async () => {
    touch();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      configurable: true,
    });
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
