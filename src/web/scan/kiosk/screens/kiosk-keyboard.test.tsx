import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, fresh, run, T0 } from '../fixtures.test-support.ts';
import { reduce } from '../reduce-flow.ts';
import type { KioskEffect, KioskEvent, KioskInput, KioskState } from '../types.ts';
import { applyKey, CODE_CHARS } from './kiosk-keyboard.tsx';
import { KioskStage } from './kiosk-stage.tsx';
import { KIOSK_PANELS } from './panels.ts';

vi.mock('../../camera/controller.ts', () => ({
  createCamera: () => ({ start: () => undefined, stop: () => undefined }),
}));

const effects: KioskEffect[] = [];
function Harness({ initial }: { initial: KioskState }) {
  const [state, setState] = useState(initial);
  const controller = {
    dispatch(input: KioskInput) {
      setState((s) => {
        const step = reduce(s, { ...input, now: T0 } as KioskEvent);
        effects.push(...step.effects);
        return step.state;
      });
    },
    read: () => undefined,
  };
  return (
    <KioskStage
      state={state}
      controller={controller}
      brand={{ name: 'Rain City Fit', logoUrl: null }}
      panels={KIOSK_PANELS}
    />
  );
}
const mount = (state = fresh()) => {
  effects.length = 0;
  return render(<Harness initial={state} />);
};
const open = (id: string) =>
  fireEvent.click(document.querySelector(`[data-action="${id}"]`) as Element);
const keys = () => within(screen.getByTestId('kiosk-keys'));
const tap = (...names: string[]) => {
  for (const n of names) fireEvent.click(keys().getByRole('button', { name: n }));
};
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

afterEach(cleanup);

describe('kiosk keyboard', () => {
  it('typing through the keys fills the last name, Next moves to the phone, digits fill it', () => {
    mount();
    open('findMe');
    tap('V', 'A', 'N', 'Space', 'D', 'Y', 'K', 'E');
    expect(field('Last name').value).toBe('Van Dyke');
    fireEvent.click(keys().getByText('Next'));
    expect(document.activeElement).toBe(field('Last 4 of phone'));
    for (const d of ['0', '1', '4', '2', '9']) fireEvent.click(keys().getByText(d));
    expect(field('Last 4 of phone').value).toBe('\u2022\u2022\u2022\u2022');
    expect((screen.getByTestId('kiosk-lookup-go') as HTMLButtonElement).disabled).toBe(false);
  });

  it('backspace removes the last character', () => {
    mount();
    open('findMe');
    tap('A', 'B', 'C');
    expect(field('Last name').value).toBe('Abc');
    fireEvent.click(keys().getByLabelText('Delete'));
    expect(field('Last name').value).toBe('Ab');
  });

  it('email keys stay lower case and .com lands whole', () => {
    mount();
    open('leaving');
    fireEvent.click(screen.getByTestId('kiosk-lookup-kind'));
    tap('m', 'a', '@', '.com');
    expect(field('Email').value).toBe('ma@.com');
  });

  it('the code grid is the 20 key QuadCode alphabet and fills the eight cells', () => {
    mount();
    open('code');
    const labels = within(screen.getByTestId('kiosk-keys'))
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(labels).toHaveLength(20);
    expect(CODE_CHARS.join('')).toBe('23456789CFHJKMPRTVWX');
    for (const bad of ['I', 'L', 'O', 'U', '0', '1', 'Z', 'B']) expect(labels).not.toContain(bad);
    for (const k of ['K', '7', 'H', '2', 'M', '9', 'X', 'C']) fireEvent.click(keys().getByText(k));
    const input = document.querySelector('#kiosk-code-input') as HTMLInputElement;
    expect(input.value).toBe('K7H2M9XC');
    expect(document.querySelectorAll('.kcode-cell')).toHaveLength(8);
    expect(document.querySelectorAll('.kcode-group')).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Delete'));
    expect(input.value).toBe('K7H2M9X');
  });

  it('a hardware keyboard still types into the same fields', () => {
    mount();
    open('findMe');
    fireEvent.change(field('Last name'), { target: { value: 'Okafor' } });
    expect(field('Last name').value).toBe('Okafor');
    tap('S');
    expect(field('Last name').value).toBe('Okafors');
  });

  it('fields take no system keyboard and are not read only', () => {
    mount();
    open('findMe');
    for (const el of document.querySelectorAll('.kpanel input')) {
      expect(el.getAttribute('inputmode')).toBe('none');
      expect((el as HTMLInputElement).readOnly).toBe(false);
      expect(el.getAttribute('autocapitalize')).toBe('off');
    }
  });

  it('the idle reset removes the keyboard and what it typed', () => {
    mount();
    open('findMe');
    tap('A', 'B');
    const typed: KioskState = {
      ...fresh(),
      screen: {
        s: 'lookup',
        kind: 'name_phone',
        direction: null,
        value: 'Ab',
        busy: false,
        missed: false,
      },
    };
    const { state } = run(typed, [[T0 + (CONFIG.idle.resetS + 1) * 1000, { type: 'tick' }]]);
    cleanup();
    mount(state);
    expect(screen.queryByTestId('kiosk-keys')).toBeNull();
    expect(document.body.textContent).not.toContain('Ab');
  });

  it('applyKey capitalises names after a space and hyphen, never past the limit', () => {
    expect(applyKey('', 'a', 'letters')).toBe('A');
    expect(applyKey('Van', ' ', 'letters')).toBe('Van ');
    expect(applyKey('Van ', 'd', 'letters')).toBe('Van D');
    expect(applyKey('Ng-', 'b', 'letters')).toBe('Ng-B');
    expect(applyKey('0142', '5', 'digits', 4)).toBe('0142');
    expect(applyKey('K', 'I', 'code', 8)).toBe('K');
    expect(applyKey('A1', 'b', 'alnum')).toBe('A1B');
    expect(applyKey('A1', '@', 'alnum')).toBe('A1');
  });
});
