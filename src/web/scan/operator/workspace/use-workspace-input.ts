import type { RefObject } from 'react';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { type InputMode, type InputModeControl, useInputMode } from './input-mode.ts';
import { useKeyboardInset } from './keyboard-inset.ts';

/**
 * The workspace's input mode and keyboard inset in one place. `pinned` is where an admin's pin
 * for the device will be read from the session; nothing carries one yet.
 */
export function useWorkspaceInput(
  _session: ScanSession,
  appRef: RefObject<HTMLElement | null>,
  pinned?: InputMode,
): InputModeControl {
  const input = useInputMode(pinned);
  useKeyboardInset(appRef, input.inset);
  return input;
}
