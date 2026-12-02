import { useEffect, useRef } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { needsSessionRefetch } from './boot/use-scan-session.ts';
import { assignOf } from './machine/assign-view.ts';
import { escapeEvent } from './machine/escape-key.ts';
import type { ScanState } from './machine/types.ts';
import { useOperatorAutostart } from './operator/use-operator-autostart.ts';
import { consoleOnScreen, duoPosture } from './platform/camera-disabled.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { useNativeCapabilities } from './platform/use-native-capabilities.ts';

/** Which layout this device runs: operator workspace, duo panel or handheld, and its reader. */
export function useLoopFlags(
  runtime: ScanRuntime,
  session: ScanSession,
  s: ScanState,
  phone: boolean,
) {
  const nativeCapabilities = useNativeCapabilities();
  const duoLayout = duoPosture(nativeCapabilities?.layout);
  const operator = session.workspace?.device.effectiveSurface === 'operator';
  const operatorPane = operator || duoLayout;
  // Phones keep the handheld layout and its operator panel.
  const handheld = phone && !operatorPane;
  const auto = consoleOnScreen(session, nativeCapabilities?.layout);
  const workspace = useOperatorAutostart(runtime, auto, s.started) && !phone;
  const nativeBarcode =
    session.workspace?.device.capabilities?.nativeBarcode ??
    nativeCapabilities?.platform === 'android';
  const readerUsable =
    (s.reader.kind === 'barcode' && nativeBarcode) ||
    (s.reader.kind === 'nfc' && nativeCapabilities?.vas.available === true);
  return {
    nativeCapabilities,
    duoLayout,
    operator,
    operatorPane,
    handheld,
    auto,
    workspace,
    readerUsable,
  };
}

/** Escape closes the open overlay, or the PIN pad inside the assign flow. */
export function useEscapeKey(
  s: ScanState,
  dispatch: (event: NonNullable<ReturnType<typeof escapeEvent>>) => void,
) {
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const next = escapeEvent(Boolean(s.overlay), Boolean(assignOf(s)?.pin?.open));
      if (next) dispatch(next);
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [s, dispatch]);
}

/** Clears the screen's own panels (each setter takes its empty value) whenever the overlay closes. */
export function useOverlayReset(
  overlay: unknown,
  setters: [(v: false) => void, (v: null) => void, (v: null) => void],
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the overlay closes
  useEffect(() => {
    if (overlay !== null) return;
    setters[0](false);
    setters[1](null);
    setters[2](null);
  }, [overlay]);
}

/** Asks for a fresh session when the server's config revision moves past this one. */
export function useSessionRefetch(
  session: ScanSession,
  s: ScanState,
  refetch: () => Promise<void>,
) {
  const requestedRev = useRef(0);
  const rev = (s.counts ?? session.counts).configRev;
  useEffect(() => {
    if (needsSessionRefetch(session, s) && requestedRev.current !== rev) {
      requestedRev.current = rev;
      void refetch();
    }
  }, [session, s, rev, refetch]);
}
