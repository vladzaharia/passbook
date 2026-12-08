import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { LookupTray } from './lookup-tray.tsx';

function setup(allowPeople = true, found = 'not_found') {
  const lookup = vi.fn<ScanApi['lookup']>().mockResolvedValue({ items: [], more: false });
  const resolve = vi
    .fn<ScanApi['resolve']>()
    .mockResolvedValue(
      fixtureOutcome('refused', found === 'not_found' ? 'not_found' : 'voided') as never,
    );
  const onCode = vi.fn();
  const onClose = vi.fn();
  render(
    <LookupTray
      open
      allowPeople={allowPeople}
      api={{ lookup, resolve } as unknown as ScanApi}
      onClose={onClose}
      onCheckIn={vi.fn()}
      onCode={onCode}
    />,
  );
  return { lookup, resolve, onCode, onClose };
}
const key = (d: string) => fireEvent.click(screen.getByRole('button', { name: d }));
const field = () => screen.getByRole('textbox', { name: 'Name, email or code' });

describe('Enter code tray', () => {
  it('types on the keypad into a field that raises no keyboard', () => {
    setup();
    for (const d of '4081') key(d);
    expect(field()).toHaveValue('4081');
    expect(field()).toHaveAttribute('inputmode', 'none');
    expect(field()).toHaveAttribute('autocomplete', 'off');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(field()).toHaveValue('408');
  });

  it('Look up sends the exact code as a manual read', async () => {
    const { resolve, onCode } = setup(true, 'found');
    for (const d of '4081') key(d);
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => expect(onCode).toHaveBeenCalledWith('4081'));
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({ input: { code: '4081', method: 'manual' } }),
      expect.anything(),
    );
  });

  it('is empty until something is typed', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Look up' })).toBeDisabled();
  });

  it('ABC hands the field to the system keyboard, and 123 takes it back', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Letters' }));
    expect(field()).toHaveAttribute('inputmode', 'text');
    expect(screen.queryByTestId('scan-keypad')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(field()).toHaveAttribute('inputmode', 'none');
    expect(screen.getByTestId('scan-keypad')).toBeVisible();
  });

  it('with lookup off, ABC shows only the 12 letters of the alphabet', () => {
    setup(false);
    fireEvent.click(screen.getByRole('button', { name: 'Letters' }));
    const keys = screen
      .getByTestId('scan-quad-letters')
      .querySelectorAll('button:not([data-kind])');
    expect([...keys].map((k) => k.textContent).join('')).toBe('CFHJKMPRTVWX');
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
  });

  it('with lookup off it takes a code only: ABC stays for the code letters, Enter', () => {
    setup(false);
    expect(screen.getByRole('button', { name: 'Letters' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Code' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeVisible();
  });

  it('close leaves', () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('typed pass code', () => {
  const GOOD = DEMO_PRINT_CODE;
  const typo = `${GOOD.slice(0, 31)}${GOOD.endsWith('2') ? '3' : '2'}`;
  const swapped = `${GOOD.slice(0, 4)}${GOOD[5]}${GOOD[4]}${GOOD.slice(6)}`;
  const submitWith = (value: string) => {
    const s = setup();
    fireEvent.change(field(), { target: { value } });
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    return s;
  };

  it.each([
    ['flat', GOOD],
    ['grouped', GOOD.match(/.{4}/g)?.join(' ') ?? ''],
    ['hyphenated lower case', GOOD.toLowerCase().match(/.{4}/g)?.join('-') ?? ''],
    ['aliased', GOOD.replace('6', 'G').replace('M', 'N')],
  ])('accepts %s input and sends the flat code', async (_name, value) => {
    const { resolve } = submitWith(value);
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve.mock.calls[0]?.[0].input).toMatchObject({ code: GOOD });
  });

  it.each([
    ['a wrong character', typo],
    ['a transposition', swapped],
  ])('rejects %s before any lookup', (_name, value) => {
    vi.useFakeTimers();
    const { resolve, lookup, onCode } = submitWith(value);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    vi.useRealTimers();
    expect(screen.getByRole('alert').textContent).toContain('Code not recognised');
    expect(resolve).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(onCode).not.toHaveBeenCalled();
  });

  it('shows a code upper case on two rows of four groups but keeps the typed text', async () => {
    const { resolve } = setup();
    const lower = GOOD.toLowerCase();
    fireEvent.change(field(), { target: { value: lower } });
    const up = GOOD.match(/.{4}/g) ?? [];
    expect((field() as HTMLTextAreaElement).value).toBe(
      `${up.slice(0, 4).join(' ')}\n${up.slice(4).join(' ')}`,
    );
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve.mock.calls[0]?.[0].input).toMatchObject({ code: GOOD });
  });

  it('keeps the caret on edits inside a grouped code and Backspace at a gap deletes the character before it', () => {
    setup();
    const el = field() as HTMLTextAreaElement;
    fireEvent.change(el, { target: { value: GOOD.toLowerCase() } });
    const edit = (value: string, caret: number, inputType: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, value);
      el.setSelectionRange(caret, caret);
      fireEvent(el, new InputEvent('input', { bubbles: true, inputType }));
    };
    // Backspace right after the first gap removes the space; the character before it goes instead.
    edit(el.value.replace('H6K3 ', 'H6K3'), 4, 'deleteContentBackward');
    expect(el.value.startsWith('H6K4 V5JW')).toBe(true);
    expect(el.selectionStart).toBe(3);
    // Typing mid-field leaves the caret after the new character.
    edit(`${el.value.slice(0, 2)}C${el.value.slice(2)}`, 3, 'insertText');
    expect(el.value.startsWith('H6CK 4V5J')).toBe(true);
    expect(el.selectionStart).toBe(3);
  });

  it('stores exactly what was typed: case, hyphens and mid-field edits', async () => {
    vi.useFakeTimers();
    const { lookup } = setup();
    const el = field() as HTMLTextAreaElement;
    const lookedUp = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      return lookup.mock.calls.at(-1)?.[0].q;
    };
    fireEvent.change(el, { target: { value: 'c2fhjkmprtvw' } });
    expect(el.value).toBe('C2FH JKMP RTVW');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      el,
      'C2FH JKMP RTVWx',
    );
    el.setSelectionRange(15, 15);
    fireEvent(el, new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    expect(await lookedUp()).toBe('c2fhjkmprtvwx');
    fireEvent.change(el, { target: { value: 'mc-2345-678x' } });
    expect(el.value).toBe('mc-2345-678x');
    expect(await lookedUp()).toBe('mc-2345-678x');
    vi.useRealTimers();
  });

  it.each([
    ['grouped', 'H6K3 4V5J W3T8 34MM 494V M3W5 9W3W WK9J'],
    ['multi-line', 'H6K3 4V5J W3T8 34MM\n494V M3W5 9W3W WK9J'],
  ])('shows a pasted %s code on two rows and submits the canonical code', async (_n, pasted) => {
    const { resolve } = setup();
    fireEvent.change(field(), { target: { value: pasted } });
    expect((field() as HTMLTextAreaElement).value).toBe('H6K3 4V5J W3T8 34MM\n494V M3W5 9W3W WK9J');
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve.mock.calls[0]?.[0].input).toMatchObject({ code: GOOD });
  });

  it('Enter in the field submits once after a fast burst of input', async () => {
    const { resolve } = setup();
    for (let n = 1; n <= GOOD.length; n++)
      fireEvent.change(field(), { target: { value: GOOD.slice(0, n) } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]?.[0].input).toMatchObject({ code: GOOD });
  });

  it('searches a name made of code letters as typed', async () => {
    vi.useFakeTimers();
    const { lookup } = setup();
    fireEvent.change(field(), { target: { value: 'Chung Hung' } });
    expect((field() as HTMLInputElement).value).toBe('Chung Hung');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    vi.useRealTimers();
    expect(lookup).toHaveBeenCalledWith({ q: 'Chung Hung' }, expect.anything());
  });

  it('keeps a member number as typed when it is looked up', async () => {
    const { resolve } = setup();
    fireEvent.change(field(), { target: { value: 'MC2345678' } });
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    expect(resolve.mock.calls[0]?.[0].input).toMatchObject({ code: 'MC2345678' });
  });
});
