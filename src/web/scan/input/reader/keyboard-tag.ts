import type { NfcReaderRole, NfcReaderSettings } from '../../../../shared/contracts/nfc-reader.ts';
import type { TagRead } from '../../../../shared/contracts/nfc-tags.ts';
import { isKioskRole } from '../../../../shared/scan-roles.ts';
import { WEDGE_UID } from '../../assign/tag-reader.ts';

/** What the page knows about the keyboard reader, read fresh for every typed code. */
export interface KeyboardTagContext {
  role: NfcReaderRole;
  /** The device's reader setting; null when it names none. */
  settings: Pick<NfcReaderSettings, 'use' | 'connection'> | null;
  /** A kiosk reads a keyboard reader only once the staff menu pinned it. */
  staffMenuPinned?: boolean;
  /** An app or Web Bluetooth slot is active: it reads the card itself, so a typed copy would read twice. */
  slotActive?: boolean;
  /** The assign card is at its tag step: a bare ID-shaped code is a tag too. */
  assignStep?: boolean;
}

const keyboardReaderNamed = (ctx: KeyboardTagContext): boolean => {
  const s = ctx.settings;
  if (!s?.use || s.connection !== 'keyboard') return false;
  return isKioskRole(ctx.role) ? ctx.staffMenuPinned === true : true;
};

/**
 * A code typed by a keyboard-mode reader (design 6). The prefix proves nothing: the server decides what a
 * UID-only read may do. Null: only a code. `'drop'`: a keyboard reader's code that a slot already read.
 * A prefixed code that is not a 4, 7 or 10 byte UID is an empty tag, refused locally as `not_found`.
 */
export function parseKeyboardTag(code: string, ctx: KeyboardTagContext): TagRead | 'drop' | null {
  if (keyboardReaderNamed(ctx) && code.startsWith('`')) {
    if (ctx.slotActive) return 'drop';
    const uid = code.slice(1);
    return WEDGE_UID.test(uid)
      ? { uid: uid.toLowerCase(), tech: 'unknown', source: 'keyboard' }
      : { tech: 'unknown', source: 'keyboard' };
  }
  if (ctx.assignStep && WEDGE_UID.test(code))
    return { uid: code.toLowerCase(), tech: 'unknown', source: 'keyboard' };
  return null;
}
