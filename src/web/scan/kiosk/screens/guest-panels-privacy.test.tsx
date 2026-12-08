import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, fresh, seeDesk, T0 } from '../fixtures.test-support.ts';
import { reduce } from '../reduce-flow.ts';
import type { KioskEffect, KioskEvent, KioskInput, KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';
import { KIOSK_PANELS } from './panels.ts';

vi.mock('../../camera/controller.ts', () => ({
  createCamera: () => ({ start: () => undefined, stop: () => undefined }),
}));

const brand = { name: 'Rain City Fit', logoUrl: null };
const effects: KioskEffect[] = [];
let clockNow = T0;
let send: (input: KioskInput) => void = () => undefined;
let current: KioskState = fresh();

/** The real reducer behind the real stage, with the clock in the test's hands. */
function Harness() {
  const [state, setState] = useState(fresh());
  current = state;
  send = (input) =>
    setState((s) => {
      const step = reduce(s, { ...input, now: clockNow } as KioskEvent);
      effects.push(...step.effects);
      current = step.state;
      return step.state;
    });
  return (
    <KioskStage
      state={state}
      controller={{ dispatch: send, read: () => undefined }}
      brand={brand}
      panels={KIOSK_PANELS}
    />
  );
}

const mount = () => {
  effects.length = 0;
  clockNow = T0;
  return render(<Harness />);
};
const open = (id: string) =>
  fireEvent.click(document.querySelector(`[data-action="${id}"]`) as Element);
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const key = (label: string) => {
  const keys = screen.getByTestId('kiosk-keys');
  const btn = [...keys.querySelectorAll('button')].find((b) => b.textContent === label);
  fireEvent.click(btn as Element);
};
const answer = (source: 'lookup' | 'code') =>
  act(() => send({ type: 'view', epoch: current.epoch, source, view: seeDesk }));

afterEach(cleanup);

describe('Find me on a public screen', () => {
  it('shows the phone digits as dots, never in clear', () => {
    mount();
    open('findMe');
    fireEvent.change(field('Last name'), { target: { value: 'Robles' } });
    fireEvent.change(field('Last 4 of phone'), { target: { value: '4417' } });
    expect(field('Last 4 of phone').type).toBe('text');
    expect(field('Last 4 of phone').value).toBe('\u2022\u2022\u2022\u2022');
    expect(document.body.textContent).not.toContain('4417');
  });

  it('clears every field once sent, and keeps them clear through the miss', () => {
    mount();
    open('findMe');
    fireEvent.change(field('Last name'), { target: { value: 'Robles' } });
    fireEvent.change(field('Last 4 of phone'), { target: { value: '4417' } });
    fireEvent.click(screen.getByTestId('kiosk-lookup-go'));
    expect(effects).toContainEqual(expect.objectContaining({ t: 'lookup', value: 'Robles 4417' }));
    expect(field('Last name').value).toBe('');
    expect(field('Last 4 of phone').value).toBe('');
    answer('lookup');
    expect(screen.getByRole('alert').textContent).toBe("We couldn't find you");
    expect(field('Last name').value).toBe('');
    expect(field('Last 4 of phone').value).toBe('');
    expect(document.body.textContent).not.toMatch(/robles|4417/i);
    expect(screen.getAllByText('Get help').length).toBeGreaterThan(0);
  });

  it('focus is back on the first field when the send ends and after Try again', () => {
    mount();
    open('findMe');
    fireEvent.change(field('Last name'), { target: { value: 'Robles' } });
    fireEvent.change(field('Last 4 of phone'), { target: { value: '4417' } });
    fireEvent.focus(field('Last 4 of phone'));
    fireEvent.click(screen.getByTestId('kiosk-lookup-go'));
    expect(field('Last name').disabled).toBe(true);
    answer('lookup');
    expect(document.activeElement).toBe(field('Last name'));
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByText('Try again'));
    expect(document.activeElement).toBe(field('Last name'));
  });

  it('typing on the on-screen keys is activity: the idle wipe comes after the last key', () => {
    const { resetS } = CONFIG.idle;
    mount();
    open('findMe');
    clockNow = T0 + (resetS - 5) * 1000;
    key('R');
    expect(current.idle.lastInputAt).toBe(clockNow);
    const last = clockNow;
    act(() => send({ type: 'tick' }));
    expect(current.screen).toMatchObject({ s: 'lookup' });
    clockNow = last + (resetS - 1) * 1000;
    act(() => send({ type: 'tick' }));
    expect(current.screen.s).toBe('lookup');
    clockNow = last + resetS * 1000;
    act(() => send({ type: 'tick' }));
    expect(current.screen.s).toBe('home');
    expect(document.querySelector('.kpanel')).toBeNull();
  });
});

describe('the code panel', () => {
  it('clears the cells once sent, comes back empty after a miss and refocuses', () => {
    mount();
    open('code');
    const input = document.querySelector('#kiosk-code-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'K7H4XR2C' } });
    fireEvent.click(screen.getByTestId('kiosk-code-go'));
    expect(effects).toContainEqual(expect.objectContaining({ t: 'code', code: 'K7H4XR2C' }));
    expect(input.value).toBe('');
    expect(document.querySelector('.kcode')?.textContent).toBe('');
    answer('code');
    expect(screen.getByRole('alert').textContent).toBe("That code didn't work");
    expect(document.querySelector('.kcode')?.textContent).toBe('');
    expect(document.activeElement).toBe(input);
    input.blur();
    fireEvent.click(screen.getByText('Try again'));
    expect(document.activeElement).toBe(input);
  });
});
