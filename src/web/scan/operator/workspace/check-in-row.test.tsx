import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { field, key, PASS, setup } from './workspace.test-support.tsx';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    configurable: true,
  });
});
afterEach(() => vi.restoreAllMocks());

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
const lookup = async () => ({
  items: [
    {
      passId: PASS,
      title: 'Maya Okafor',
      subtitle: null,
      templateName: 'Member',
      status: 'active' as const,
      maskedEmail: null,
      photoUrl: null,
      doorState: null,
      lastScanAt: null,
    },
  ],
  more: false,
});

async function searched(card: Record<string, unknown>) {
  const h = setup({ lookup, card });
  field().focus();
  fireEvent.change(field(), { target: { value: 'maya' } });
  await waitFor(() => expect(document.querySelector('[data-selected]')).not.toBeNull());
  return h;
}
const chord = () => key(field(), { key: 'Enter', code: 'Enter', ctrlKey: true });
const frames = () =>
  act(async () => {
    for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
  });

describe('Cmd+Enter from the search field', () => {
  it('checks in a checkable row and leaves focus in the field with the query selected', async () => {
    const { checkIn: run, resolve } = await searched({ actions: [checkIn()] });
    chord();
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await frames();
    expect(run.mock.calls[0]?.[1]).toBe('in');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);
  });

  it('a second chord while the first is pending sends one check in', async () => {
    const { checkIn: run, resolve } = await searched({ actions: [checkIn()] });
    chord();
    chord();
    await waitFor(() => expect(run).toHaveBeenCalled());
    await frames();
    chord();
    await frames();
    expect(run).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('a double click on the hover Check in sends one check in', async () => {
    const { checkIn: run } = await searched({ actions: [checkIn()] });
    const button = document.querySelector('.op-row-check') as HTMLElement;
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(run).toHaveBeenCalled());
    await frames();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['locked', { actions: [checkIn({ lock: 'approval' })] }],
    ['already in', { actions: [checkIn()], door: { state: 'in' } }],
    ['a family', { actions: [checkIn()], bundle: { size: 3, checkedIn: 0, members: [] } }],
  ])('only opens the record when %s', async (_name, card) => {
    const { checkIn: run, resolve } = await searched(card);
    chord();
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    await frames();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('switching list from a focused row', () => {
  it('lands on the next list’s roving row, not its li', async () => {
    setup();
    const row = await screen.findByTestId('op-activity-row');
    row.focus();
    key(row, { key: '1', code: 'Digit1', altKey: true });
    await frames();
    expect(document.activeElement?.hasAttribute('data-roving')).toBe(true);
    expect(document.activeElement?.tagName).toBe('BUTTON');
  });
});
