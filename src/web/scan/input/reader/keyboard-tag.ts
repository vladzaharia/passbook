import type { NfcReaderRole, NfcReaderSettings } from '../../../../shared/contracts/nfc-reader.ts';
import type { TagRead } from '../../../../shared/contracts/nfc-tags.ts';
import { isKioskRole } from '../../../../shared/scan-roles.ts';

/** What the page knows about the keyboard reader, read fresh for every typed code. */
export interface KeyboardTagContext {
  role: NfcReaderRole;
  /** The device's reader setting; null when it names none. */
  settings: Pick<NfcReaderSettings, 'use' | 'connection'> | null;
  /** A kiosk reads a keyboard reader only once the staff menu pinned it. */
  staffMenuPinned?: boolean;
  /** The assign card is at its tag step: a bare ID-shaped code is a tag too. */
  assignStep?: boolean;
}

const PREFIXED = /^`([0-9A-Fa-f]{8}|[0-9A-Fa-f]{14}|[0-9A-Fa-f]{20})$/;
const BARE = /^(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{14}|[0-9A-Fa-f]{20})$/;

const keyboardReaderNamed = (ctx: KeyboardTagContext): boolean => {
  const s = ctx.settings;
  if (!s?.use || s.connection !== 'keyboard') return false;
  return isKioskRole(ctx.role) ? ctx.staffMenuPinned === true : true;
};

/**
 * A code typed by a keyboard-mode reader (design 6). The prefix proves nothing: the server decides what a
 * UID-only read may do. Returns null when the code is only a code. A prefixed code that is not a 4, 7 or 10 byte
 * UID is an empty tag, which the device refuses locally as `not_found`.
 */
export function parseKeyboardTag(code: string, ctx: KeyboardTagContext): TagRead | null {
  if (keyboardReaderNamed(ctx) && code.startsWith('`')) {
    const m = PREFIXED.exec(code);
    return m?.[1]
      ? { uid: m[1].toLowerCase(), tech: 'unknown', source: 'keyboard' }
      : { tech: 'unknown', source: 'keyboard' };
  }
  if (ctx.assignStep && BARE.test(code))
    return { uid: code.toLowerCase(), tech: 'unknown', source: 'keyboard' };
  return null;
}
