import type { ScanAppDiagnostics } from '../../../shared/contracts/scan-app-diagnostics.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { connectNativeReader } from '../input/native-reader.ts';
import type { NativeReadersDeps } from '../input/native-readers.ts';
import {
  departure,
  liveIds,
  onScreen,
  outcomeOf,
  type ReadResult,
} from '../input/native-settle.ts';
import type { RawRead, ScanInput } from '../input/types.ts';
import { readFate } from '../machine/reduce-read.ts';
import type { ScanState } from '../machine/types.ts';
import { customerBrandingOf, customerSoundOf, customerZoneOf } from './customer-branding.ts';
import { bindDeviceModeHint } from './device-mode-hint.ts';
import { type EffectiveInputs, readAllowed, shellInputsOf } from './effective-inputs.ts';
import { clearHapticSender, setHapticSender } from './haptics.ts';
import { builtinKeyReady, usbKeyReader } from './key-runtime.ts';
import { getNativeCapabilities, setNativeCapabilities } from './native-capabilities.ts';
import { createDiagnosticsForwarder } from './native-shell-diagnostics.ts';
import { clearStepUpBridge, registerStepUpBridge } from './step-up-native.ts';

interface Deps {
  session: () => ScanSession;
  /** Puts a read on the bus (the machine's input), without the idle checks. */
  dispatch(read: RawRead): ScanInput | Promise<ScanInput>;
  now(): number;
  held(): boolean;
  /** A sheet that holds the input takes the read (true); the door never sees it. */
  claim?(read: RawRead): boolean;
  idle(): boolean;
  notice(text: string, polite?: boolean): void;
  snapshot(): { state: ScanState };
  nfcReader(): boolean;
  syncCameraMode(): void;
  /** Close or open the camera as the console comes on or off screen with a fold. */
  turnCamera(): void;
  /** Restart a running camera so it picks from the cameras the device has now. */
  refreshCamera(): void;
  /** Back to scanning once the tag sheet is gone: the camera restarts if the sheet took it. */
  reviveCamera?(): void;
  /** The inputs that are on; absent: all of them. */
  inputs?(): EffectiveInputs;
  /** `POST /scan/device/diagnostics`. */
  diagnostics(body: ScanAppDiagnostics): Promise<unknown>;
  tagEnded: Set<(why: 'cancelled' | 'timeout') => void>;
  fail(key: string): void;
  /** External readers: attach point and settings from the reader runtime. */
  readers?: Pick<NativeReadersDeps, 'role' | 'use' | 'attach' | 'onReaders'> & {
    /** Whether hello lists `nfcReaders` for this device. */
    advertise?: () => boolean;
  };
}

/** The app bridge: reads in, verdicts and customer display status out. Null outside a native shell. */
export function createNativeRuntime(d: Deps) {
  let tagReading = false;
  let vasFallbackNoticeShown = false;
  let native: ReturnType<typeof connectNativeReader> = null;
  let mine: ((pattern: number[]) => void) | null = null;
  let layoutKey: string | undefined;
  const forward = createDiagnosticsForwarder(d.diagnostics, (ids) =>
    native?.shell.crashReportsAck(ids),
  );
  setHapticSender(null);
  /** Every native read gets an answer: tracked by input id, or ended now with why. */
  const emitNative = (read: RawRead): ReadResult | Promise<ReadResult> => {
    if (d.held()) return { error: true };
    if (d.claim?.(read)) return { drop: 'closed' };
    // An app that does not know `inputs` still reads what the page turned off.
    const inputs = d.inputs?.();
    if (inputs && !readAllowed(inputs, read)) return { drop: 'closed' };
    if (d.idle()) {
      d.notice('Not scanning right now. Resume, then scan again.', false);
      return { error: true };
    }
    // The state the read arrives in: a rescan's hash delays the stamp by milliseconds, which the drop reason ignores.
    const before = d.snapshot().state;
    const answer = (input: ScanInput): ReadResult => {
      if (liveIds(d.snapshot().state).has(input.id)) return { track: input.id };
      return { drop: readFate(before, input, d.now()) === 'duplicate' ? 'duplicate' : 'closed' };
    };
    // The tag sheet is over once a tag arrives: the camera comes back beside it.
    if (read.tag) d.reviveCamera?.();
    const input = d.dispatch(read);
    return input instanceof Promise ? input.then(answer) : answer(input);
  };
  let sentInputs = '';
  /** Tell the app which inputs to arm; sent when they change, and again when the app's features do. */
  const syncInputs = (force = false) => {
    if (!native || !d.inputs) return;
    const switches = shellInputsOf(d.inputs());
    const key = JSON.stringify(switches);
    if ((force || key !== sentInputs) && native.shell.inputs(switches)) sentInputs = key;
  };
  let prev = d.snapshot().state;
  /** Answer the read on screen, then end tracked reads the machine let go of. */
  const settle = (s: ScanState) => {
    if (!native) return;
    const shown = onScreen(s);
    if (shown) native.result(shown.id, shown.outcome);
    const live = liveIds(s);
    for (const id of native.unanswered()) {
      if (live.has(id)) continue;
      native.dropped(id, departure(prev, id));
    }
  };
  native = connectNativeReader({
    read: emitNative,
    settleNow: () => settle(d.snapshot().state),
    cancelled(id) {
      const l = d.snapshot().state.loop;
      if ((l.s === 'checking' || l.s === 'applying') && l.input.id === id) d.fail(l.key);
    },
    unsupported: () =>
      d.notice('Wallet pass verification is unavailable. Scan the barcode.', false),
    tagEnded(why) {
      // Any end is the sheet closing; iPhone NFC never reopens on its own, so the camera is the way back.
      d.reviveCamera?.();
      for (const listener of d.tagEnded) listener(why);
    },
    settleReady(on, haptic) {
      mine = on ? haptic : null;
      setHapticSender(mine);
    },
    readers: d.readers,
    keying: {
      transportReady: (t) =>
        t === 'usb' ? usbKeyReader(native?.readers?.readers() ?? []) !== null : builtinKeyReady(),
      usbReader: () => usbKeyReader(native?.readers?.readers() ?? []),
    },
    advertiseReaders: d.readers?.advertise,
    shell: {
      crashReports: (reports) => void forward(reports),
      featuresChanged: () => syncInputs(true),
    },
    capabilities(value) {
      void setNativeCapabilities(value).then((snapshot) => {
        // A fold or a display change can add or drop cameras: look again, not on the first snapshot.
        const nextLayout = JSON.stringify(snapshot?.layout ?? null);
        d.turnCamera();
        if (layoutKey !== undefined && layoutKey !== nextLayout) d.refreshCamera();
        layoutKey = nextLayout;
        // Android reads tags continuously: ask for them with every start from now on.
        const nfc = getNativeCapabilities()?.nfc;
        const wants = nfc?.continuous === true && nfc.formats.includes('tag-uid');
        if (wants !== tagReading) {
          tagReading = wants;
          native?.setTagReading(wants);
          const { started, block } = d.snapshot().state;
          if (started && !block && !document.hidden) native?.start();
        }
        const vasOff = getNativeCapabilities()?.vas.available === false;
        if (!vasFallbackNoticeShown && d.nfcReader() && vasOff) {
          d.notice('Wallet pass verification is unavailable. Scan the barcode.', false);
          vasFallbackNoticeShown = true;
        }
        d.syncCameraMode();
      });
    },
  });
  if (native) registerStepUpBridge(native.shell);
  const unbindHint = native
    ? bindDeviceModeHint(() => native?.shell.deviceModeHint() ?? false)
    : null;
  native?.customerBranding(
    customerBrandingOf(d.session()),
    customerSoundOf(d.session()),
    customerZoneOf(d.session()),
  );
  return {
    native,
    /** Reflect the machine on the app: customer display status, the verdict, stop on block. */
    syncInputs,
    sync(s: ScanState) {
      if (!native) return;
      settle(s);
      if (s.loop.s === 'checking' || s.loop.s === 'applying')
        native.customerStatus('checking', s.loop.input.id);
      if (s.loop.s === 'verdict') {
        const outcome = outcomeOf(s.loop.outcome);
        const displayStatus =
          outcome === 'error'
            ? 'failed'
            : outcome === 'accepted' && s.loop.outcome.checkIn?.direction === 'out'
              ? 'checkedOut'
              : outcome;
        native.customerStatus(displayStatus, s.loop.input.id);
      }
      if (s.loop.s === 'ready' || s.loop.s === 'paused') native.customerStatus('ready');
      prev = s;
      if (s.block) native.stop();
    },
    dispose() {
      if (mine) clearHapticSender(mine);
      clearStepUpBridge();
      unbindHint?.();
      native?.dispose();
    },
  };
}
