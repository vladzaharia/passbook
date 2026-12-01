import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { zoneOf } from './focus.ts';

/** How the console is driven: by finger on glass, or by a keyboard. Target sizes follow the pointer, not this. */
export type InputMode = 'touch' | 'keys';

/** The docked on-screen keyboard is taller than this; a floating or shortcut-bar-only one is not. */
export const DOCKED_KEYBOARD_PX = 120;

export type ModeEvent =
  /**
   * A key only a hardware keyboard sends, already told apart from a wedge's burst. With the
   * on-screen keyboard up and a field focused, its own Tab or arrow is not a hardware key.
   */
  | { t: 'hardware-key'; inset: number; textFocus: boolean }
  | { t: 'inset'; px: number; textFocus: boolean }
  | { t: 'tap' };

const keyboardUp = (px: number, textFocus: boolean): boolean =>
  px > DOCKED_KEYBOARD_PX && textFocus;

/** Touch only when the primary pointer is coarse and no fine pointer exists. */
export const initialMode = (coarse: boolean, anyFine: boolean): InputMode =>
  coarse && !anyFine ? 'touch' : 'keys';

/**
 * The mode table as a pure step. A pin fixes the mode and ignores every signal. A tap does nothing:
 * on a touch laptop it would flip the mode back and forth.
 */
export function reduceMode(mode: InputMode, event: ModeEvent, pinned?: InputMode): InputMode {
  if (pinned) return pinned;
  switch (event.t) {
    case 'hardware-key':
      return keyboardUp(event.inset, event.textFocus) ? mode : 'keys';
    case 'inset':
      return keyboardUp(event.px, event.textFocus) ? 'touch' : mode;
    case 'tap':
      return mode;
  }
}

const matches = (query: string): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

const startMode = (): InputMode =>
  initialMode(matches('(pointer: coarse)'), matches('(any-pointer: fine)'));

const textFocused = (): boolean => zoneOf(document.activeElement) !== 'record';

export interface InputModeControl {
  mode: InputMode;
  /** The keys hook calls this for a key a hardware keyboard sent. */
  hardwareKey: () => void;
  /** The keyboard inset in px, from `useKeyboardInset`. */
  inset: (px: number) => void;
}

/** The input mode: from the pointer on mount, then from hardware keys and the on-screen keyboard. */
export function useInputMode(pinned?: InputMode): InputModeControl {
  const [signalled, setSignalled] = useState<InputMode>(startMode);
  const pin = useRef(pinned);
  pin.current = pinned;
  const step = useCallback(
    (event: ModeEvent) => setSignalled((m) => reduceMode(m, event, pin.current)),
    [],
  );
  const lastInset = useRef(0);
  const hardwareKey = useCallback(
    () => step({ t: 'hardware-key', inset: lastInset.current, textFocus: textFocused() }),
    [step],
  );
  const inset = useCallback(
    (px: number) => {
      lastInset.current = px;
      step({ t: 'inset', px, textFocus: textFocused() });
    },
    [step],
  );
  const mode = pinned ?? signalled;
  return useMemo(() => ({ mode, hardwareKey, inset }), [mode, hardwareKey, inset]);
}

export const InputModeContext = createContext<InputMode>('keys');

/** The console's current input mode, for any component under the workspace. */
export const useCurrentInputMode = (): InputMode => useContext(InputModeContext);
