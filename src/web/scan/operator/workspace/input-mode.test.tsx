import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DOCKED_KEYBOARD_PX,
  initialMode,
  type ModeEvent,
  reduceMode,
  useInputMode,
} from './input-mode.ts';

const KEYS: ModeEvent = { t: 'hardware-key', inset: 0, textFocus: false };
const keysAt = (inset: number, textFocus: boolean): ModeEvent => ({
  t: 'hardware-key',
  inset,
  textFocus,
});
const inset = (px: number, textFocus: boolean): ModeEvent => ({ t: 'inset', px, textFocus });

describe('the mode table', () => {
  it.each([
    [true, false, 'touch'],
    [true, true, 'keys'],
    [false, false, 'keys'],
    [false, true, 'keys'],
  ] as const)('on mount: coarse %s, any fine %s gives %s', (coarse, fine, mode) => {
    expect(initialMode(coarse, fine)).toBe(mode);
  });

  it('a hardware-only key changes touch to keys, and keys stays keys', () => {
    expect(reduceMode('touch', KEYS)).toBe('keys');
    expect(reduceMode('keys', KEYS)).toBe('keys');
  });

  it('the docked keyboard with a text field focused changes keys to touch', () => {
    expect(reduceMode('keys', inset(DOCKED_KEYBOARD_PX + 1, true))).toBe('touch');
  });

  it.each([
    ['at the threshold', inset(DOCKED_KEYBOARD_PX, true)],
    ['a short bar', inset(60, true)],
    ['no text field has focus', inset(400, false)],
  ])('%s leaves keys alone', (_name, event) => {
    expect(reduceMode('keys', event)).toBe('keys');
  });

  it("the on-screen keyboard's own key, with its inset up and a field focused, is not hardware", () => {
    expect(reduceMode('touch', keysAt(DOCKED_KEYBOARD_PX + 1, true))).toBe('touch');
    expect(reduceMode('touch', keysAt(0, true))).toBe('keys');
    expect(reduceMode('touch', keysAt(400, false))).toBe('keys');
  });

  it('a tap does nothing, in either mode', () => {
    expect(reduceMode('keys', { t: 'tap' })).toBe('keys');
    expect(reduceMode('touch', { t: 'tap' })).toBe('touch');
  });

  it('a pin fixes the mode and ignores every signal', () => {
    expect(reduceMode('keys', KEYS, 'touch')).toBe('touch');
    expect(reduceMode('touch', KEYS, 'keys')).toBe('keys');
    expect(reduceMode('keys', inset(400, true), 'keys')).toBe('keys');
  });
});

function media(touch: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: touch && q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('useInputMode', () => {
  it('starts from the pointer', () => {
    media(true);
    expect(renderHook(() => useInputMode()).result.current.mode).toBe('touch');
    media(false);
    expect(renderHook(() => useInputMode()).result.current.mode).toBe('keys');
  });

  it('a hardware key flips touch to keys', () => {
    media(true);
    const { result } = renderHook(() => useInputMode());
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('keys');
  });

  it('the keyboard opening flips keys to touch only while a text field has focus', () => {
    media(false);
    const input = document.createElement('input');
    document.body.append(input);
    const { result } = renderHook(() => useInputMode());
    act(() => result.current.inset(420));
    expect(result.current.mode).toBe('keys');
    input.focus();
    act(() => result.current.inset(420));
    expect(result.current.mode).toBe('touch');
  });

  it('a hardware Tab flips only once the keyboard is gone, using the last inset', () => {
    media(true);
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    const { result } = renderHook(() => useInputMode());
    act(() => result.current.inset(420));
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('touch');
    act(() => result.current.inset(0));
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('keys');
  });

  it('a pin holds against signals', () => {
    media(false);
    const { result } = renderHook(() => useInputMode('touch'));
    expect(result.current.mode).toBe('touch');
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('touch');
  });
});
