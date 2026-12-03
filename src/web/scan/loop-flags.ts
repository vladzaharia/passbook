import { useEffect, useRef } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { useMediaQuery } from '../lib/media.ts';
import { needsSessionRefetch } from './boot/use-scan-session.ts';
import { assignOf } from './machine/assign-view.ts';
import { escapeEvent } from './machine/escape-key.ts';
import type { ScanState } from './machine/types.ts';
import { useOperatorAutostart } from './operator/use-operator-autostart.ts';
import { duoPosture } from './platform/duo-division.ts';
import { CONSOLE_WIDE, consoleSurface } from './platform/local-surface.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { useNativeCapabilities } from './platform/use-native-capabilities.ts';
import { useSegmentLayout } from './platform/viewport-segments.ts';

/** Which layout this device runs: operator workspace, duo panel or handheld, and its reader. */
export function useLoopFlags(
  runtime: ScanRuntime,
  session: ScanSession,
  s: ScanState,
  phone: boolean,
) {
  const nativeCapabilities = useNativeCapabilities();
  // A PWA on a dual-screen device has no shell: its viewport segments stand in for the hinge.
  const segments = useSegmentLayout(!nativeCapabilities?.layout);
  const layout = nativeCapabilities?.layout ?? segments;
  const duoLayout = duoPosture(layout);
  const wide = useMediaQuery(CONSOLE_WIDE);
  const operator = consoleSurface(session, wide);
  const operatorPane = operator || duoLayout;
  // Everything that is not an operator pane is the handheld: 640-899 px and short landscape windows too.
  const handheld = !operatorPane;
  const auto = operator && !duoLayout;
  // The camera follows a resize that flips the surface; a turn with no change does nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: operatorPane is the trigger, not an input
  useEffect(() => {
    runtime.turnCamera();
  }, [runtime, operatorPane]);
  const workspace = useOperatorAutostart(runtime, auto, s.started) && !phone;
  const nativeBarcode =
    session.workspace?.device.capabilities?.nativeBarcode ??
    nativeCapabilities?.platform === 'android';
  const readerUsable =
    (s.reader.kind === 'barcode' && nativeBarcode) ||
    (s.reader.kind === 'nfc' && nativeCapabilities?.vas.available === true);
  return {
    nativeCapabilities,
    layout,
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
