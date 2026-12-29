import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import type { connectNativeReader } from '../input/native-reader.ts';
import type { BridgeView } from '../tag-job/caps.ts';
import type { CompactBridge } from '../tag-job/perform-compact.ts';
import type { KeyBridge } from '../tag-job/perform-key.ts';
import { getNativeCapabilities, NATIVE_CAPABILITIES_EVENT } from './native-capabilities.ts';

/** The id of a ready USB reader that passes frames through: only such a reader keys (its own transport, not its label). */
export function usbKeyReader(readers: readonly ReaderState[]): string | null {
  return (
    readers.find((r) => r.state === 'ready' && r.transport === 'usb' && r.passThrough)?.id ?? null
  );
}

/** Built-in NFC that can write: the shell lists it and the device has a tag-write format. */
export function builtinKeyReady(): boolean {
  const nfc = getNativeCapabilities()?.nfc;
  return Boolean(nfc?.available && nfc.formats.includes('tag-write'));
}

type Native = NonNullable<ReturnType<typeof connectNativeReader>>;

/** What the key job needs from the shell: a bridge per transport, and the capability view the Console is told. */
export function createKeyRuntime(
  native: Native | null,
  readerChanges: { onReadersChange(listener: () => void): () => void },
): {
  /** Inside a native shell: the only place a key job can run. */
  shell: boolean;
  bridge(transport: 'builtin' | 'usb'): KeyBridge | null;
  compactBridge(): CompactBridge | null;
  view: BridgeView;
} {
  return {
    shell: native !== null,
    compactBridge: () => native?.compactBridge() ?? null,
    bridge: (transport) => native?.keyBridge(transport) ?? null,
    view: {
      features: () => native?.features() ?? [],
      native: getNativeCapabilities,
      readers: () => native?.readers?.readers() ?? [],
      webNfc: () => false,
      subscribe(onChange) {
        window.addEventListener(NATIVE_CAPABILITIES_EVENT, onChange);
        const off = readerChanges.onReadersChange(onChange);
        return () => {
          window.removeEventListener(NATIVE_CAPABILITIES_EVENT, onChange);
          off();
        };
      },
    },
  };
}
