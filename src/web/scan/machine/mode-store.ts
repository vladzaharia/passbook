/** The mode a staff member chose on this device: kept for the tab, gone at sign-out or a switch. */

import type { ScanMode } from './identify-state.ts';

export const MODE_PREFIX = 'scan.mode.';

export const modeKey = (scannerId: string, staffId: string | null | undefined): string =>
  `${MODE_PREFIX}${scannerId}.${staffId ?? 'device'}`;

function storage(): Storage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

export function loadMode(key: string): ScanMode | null {
  try {
    const v = storage()?.getItem(key);
    return v === 'identify' || v === 'check_in' ? v : null;
  } catch {
    return null;
  }
}

/** `null` forgets the choice. */
export function saveMode(key: string, mode: ScanMode | null): void {
  try {
    if (mode === null) storage()?.removeItem(key);
    else storage()?.setItem(key, mode);
  } catch {
    // Private mode: the choice lasts for the page only.
  }
}

/** Every remembered mode on this tab, for a device-type switch. */
export function clearModes(): void {
  const s = storage();
  if (!s) return;
  const doomed: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k?.startsWith(MODE_PREFIX)) doomed.push(k);
  }
  for (const k of doomed) s.removeItem(k);
}
