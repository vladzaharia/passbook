import {
  defaultNfcReaderSettings,
  type NfcReaderRole,
} from '../../../shared/contracts/nfc-reader.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { NativeReadersDeps } from '../input/native-readers.ts';
import type { KeyboardTagContext } from '../input/reader/keyboard-tag.ts';
import { createReaderSource } from '../input/reader/reader-source.ts';
import type { ClockPort } from '../machine/ports.ts';

/**
 * The page's external-reader wiring: one reader source that native reader slots attach to, and the answers the
 * keyboard-tag rule and the tag UI need. Device reader settings come from NR8 and are not merged: `use` is the
 * contract default for the role and the keyboard reader is never named, so a prefixed code stays a code.
 */
export function createReaderRuntime(deps: {
  clock: Pick<ClockPort, 'now'>;
  /** The scanner's device role; null outside a scanner. */
  role(): string | undefined;
  notice(text: string, polite?: boolean): void;
  /** The native readers' `externalReady`: a reader is ready and allowed to read. */
  externalReady(): boolean;
  /** The kiosk's `nfcReader.use` setting. NR8 supplies it; until then a kiosk does not advertise. */
  kioskNfcReaderUse?(): boolean;
}) {
  const nfcRole = (): NfcReaderRole | null => {
    const role = deps.role();
    return isKioskRole(role) ? 'kiosk' : isStaffDeviceRole(role) ? 'scan' : null;
  };
  const use = () => {
    const role = nfcRole();
    return role !== null && defaultNfcReaderSettings(role).use;
  };
  /** Staff devices advertise readers; a kiosk only when its setting is on; customer display and monitor never. */
  const advertise = () => {
    const role = nfcRole();
    return isStaffDeviceRole(role) || (isKioskRole(role) && deps.kioskNfcReaderUse?.() === true);
  };
  const source = createReaderSource({
    clock: deps.clock,
    get role() {
      return nfcRole() ?? 'scan';
    },
    settings: () => ({ use: use() }),
    onError: (code) => deps.notice(`Reader error: ${code}`, false),
  });
  const listeners = new Set<() => void>();
  return {
    source,
    /** For `connectNativeReader`: native readers attach to the source as slots. */
    native: {
      role: () => nfcRole() ?? 'scan',
      use,
      advertise,
      attach: source.attach,
      onReaders: () => {
        for (const l of listeners) l();
      },
    } satisfies Pick<NativeReadersDeps, 'role' | 'use' | 'attach' | 'onReaders'> & {
      advertise: () => boolean;
    },
    /** Feeds `tagReaderOf`'s `externalReady` and the tag UI. */
    view: {
      externalReady: deps.externalReady,
      onReadersChange(l: () => void) {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
    },
    /** Rule 1 has no producer yet (settings: null), so a prefixed code is not a tag; a slot active drops a typed copy. */
    keyboardTag: (): KeyboardTagContext => ({
      role: nfcRole() ?? 'scan',
      settings: null,
      staffMenuPinned: false,
      slotActive: deps.externalReady(),
    }),
  };
}
