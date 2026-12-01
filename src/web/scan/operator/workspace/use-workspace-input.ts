import type { RefObject } from 'react';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { type InputMode, type InputModeControl, useInputMode } from './input-mode.ts';
import { useKeyboardInset } from './keyboard-inset.ts';

/** The admin's pin for this device; `auto` and an older server's absence pin nothing. */
export function pinnedInput(session: ScanSession): InputMode | undefined {
  const pin = session.workspace?.device.input;
  return pin === 'touch' || pin === 'keys' ? pin : undefined;
}

/** The workspace's input mode and keyboard inset in one place. */
export function useWorkspaceInput(
  session: ScanSession,
  appRef: RefObject<HTMLElement | null>,
  pinned: InputMode | undefined = pinnedInput(session),
): InputModeControl {
  const input = useInputMode(pinned);
  useKeyboardInset(appRef, input.inset);
  return input;
}
