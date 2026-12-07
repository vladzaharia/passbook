import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureInput } from '../../machine/fixtures.test-support.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { field, key, setup } from './workspace.test-support.tsx';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    configurable: true,
  });
});
afterEach(() => vi.restoreAllMocks());

const checkIn = {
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
};
const chord = () => key(field(), { key: 'Enter', code: 'Enter', ctrlKey: true });
const frames = () =>
  act(async () => {
    for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
  });
const close = () => fireEvent.click(screen.getByRole('button', { name: /^Close/ }));

/** Two hits for "maya"; the first read of the chosen pass is held until `release`. */
async function held(mode: 'wait' | 'fail' | 'none' = 'wait') {
  const h = setup({ card: { actions: [checkIn] } });
  field().focus();
  fireEvent.change(field(), { target: { value: 'maya' } });
  await waitFor(() => expect(document.querySelector('[data-selected]')).not.toBeNull());
  if (mode === 'none') return { ...h, release: () => Promise.resolve() };
  const real = h.resolve.getMockImplementation() as (body: never) => Promise<ScanOutcome>;
  let release: () => void = () => {};
  h.resolve.mockImplementationOnce((body) =>
    mode === 'fail'
      ? Promise.reject(new Error('read failed'))
      : new Promise<ScanOutcome>((done) => {
          release = () => done(real(body as never));
        }),
  );
  return { ...h, release: () => act(async () => release()) };
}

describe('a pending one-tap check in is freed on every exit', () => {
  it('after the read fails', async () => {
    const h = await held('fail');
    chord();
    await waitFor(() =>
      expect(document.querySelector('.op-rec [data-audience="staff"]')).not.toBeNull(),
    );
    close();
    await frames();
    field().focus();
    chord();
    await waitFor(() => expect(h.checkIn).toHaveBeenCalledTimes(1));
  });

  it('after the record is closed', async () => {
    const h = await held();
    chord();
    await waitFor(() => expect(h.resolve).toHaveBeenCalled());
    close();
    await frames();
    field().focus();
    chord();
    await waitFor(() => expect(h.checkIn).toHaveBeenCalledTimes(1));
  });

  it('after Down moves off the row before the read lands', async () => {
    const h = await held();
    chord();
    await waitFor(() => expect(h.resolve).toHaveBeenCalled());
    key(field(), { key: 'ArrowDown', code: 'ArrowDown' });
    key(field(), { key: 'ArrowUp', code: 'ArrowUp' });
    await frames();
    chord();
    await waitFor(() => expect(h.checkIn).toHaveBeenCalledTimes(1));
  });

  it('after a scan replaces the record', async () => {
    const h = await held();
    chord();
    await waitFor(() => expect(h.resolve).toHaveBeenCalled());
    act(() => h.store.dispatch({ type: 'read', input: fixtureInput() }));
    await frames();
    act(() => h.store.dispatch({ type: 'dismiss' }));
    await frames();
    field().focus();
    chord();
    await waitFor(() => expect(h.checkIn).toHaveBeenCalledTimes(1));
  });

  it('a record opened plainly and loaded runs from its own read', async () => {
    const h = await held('none');
    key(field(), { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(document.querySelector('[data-operator-heading]')).not.toBeNull());
    await frames();
    chord();
    await waitFor(() => expect(h.checkIn).toHaveBeenCalledTimes(1));
  });

  it('a second chord on the record while its read is pending sends one check in', async () => {
    const h = await held();
    chord();
    await waitFor(() => expect(h.resolve).toHaveBeenCalled());
    const pane = document.querySelector('[data-operator-record]') as HTMLElement;
    key(pane, { key: 'Enter', code: 'Enter', ctrlKey: true });
    await h.release();
    await frames();
    expect(h.checkIn).toHaveBeenCalledTimes(1);
  });
});
