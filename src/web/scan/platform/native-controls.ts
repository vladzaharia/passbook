import { TAG_EXTRA_COPY } from '../assign/copy.ts';
import { setNfcOn } from '../input/nfc-preference.ts';
import type { ScanStore } from '../machine/store.ts';
import type { createNativeRuntime } from './native-runtime.ts';

type Native = ReturnType<typeof createNativeRuntime>['native'];

/** The bar's NFC and tag-sheet controls, and the tag-ended listeners, for the native app. */
export function nativeControls(
  native: () => Native,
  store: ScanStore,
  tagEnded: Set<(why: 'cancelled' | 'timeout') => void>,
) {
  return {
    sharedCapture: native()?.shared,
    readNfc() {
      native()?.readNfc();
    },
    /** The bar's NFC toggle: remembered here, sent as a v2 start or stop. */
    setNfc(on: boolean) {
      setNfcOn(on);
      if (store.getSnapshot().state.started) native()?.start();
    },
    /** Opens the system sheet for one tag (iPhone, iPad). False when the app cannot. */
    readTag(): boolean {
      return native()?.tagRead(TAG_EXTRA_COPY.tapToReadPrompt) != null;
    },
    cancelTag() {
      native()?.tagCancel();
    },
    onTagEnded(listener: (why: 'cancelled' | 'timeout') => void) {
      tagEnded.add(listener);
      return () => void tagEnded.delete(listener);
    },
  };
}
