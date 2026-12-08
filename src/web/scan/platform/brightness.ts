import {
  type BrightnessTarget,
  canSetBrightness,
  latchesOverlay,
} from '../../../shared/screen-brightness.ts';
import type { createNativeShell } from './native-shell.ts';
import { createScreenDim } from './screen-dim.ts';
import { createWakeLock } from './wake-lock.ts';

type Shell = Pick<ReturnType<typeof createNativeShell>, 'has' | 'brightness'> & {
  /** The page shell offers it: the held level is resent on every `ready` without the caller wiring it. */
  onFeaturesChanged?(fn: () => void): () => void;
};
type Dim = Pick<ReturnType<typeof createScreenDim>, 'set' | 'clear'>;
type Lock = Pick<ReturnType<typeof createWakeLock>, 'requestQuiet' | 'release'>;

/**
 * Applies a resolved brightness target (`resolveBrightness`) through the shell when both sides list
 * `brightness`, else through the overlay. The op goes out only when the level changes; a refusal that
 * `latchesOverlay` hands the backlight back (`level: null`) and moves to the overlay for the life of the
 * page. A device type that does not own its backlight (`canSetBrightness`) sends and draws nothing, and a
 * refusal that arrives after a switch to such a type never latches. The overlay path also holds the wake
 * lock, asked again whenever the tab turns visible.
 */
export function createBrightness(
  shell: Shell,
  options: {
    deviceType: unknown;
    doc?: Document;
    /** Where the overlay layer mounts; defaults to `body`. */
    host?: () => HTMLElement;
    dim?: Dim;
    wakeLock?: Lock;
  },
) {
  const doc = options.doc ?? document;
  const dim = options.dim ?? createScreenDim(doc, undefined, options.host);
  const wakeLock = options.wakeLock ?? createWakeLock(() => {});
  let deviceType = options.deviceType;
  let latched = false;
  /** The level the shell confirmed with `ok`; a timeout or no reply never counts, so the next change resends. */
  let sent: number | null | undefined;
  /** A level on its way: not sent twice while its reply is awaited. */
  let inflight: number | null | undefined;
  /** The last level any op carried; the shell may hold it even unconfirmed. */
  let lastOp: number | null | undefined;
  let wanted: Pick<BrightnessTarget, 'level' | 'rampMs'> | null = null;
  let awake = false;
  let disposed = false;

  const onVisibility = () => {
    if (doc.visibilityState === 'visible') wakeLock.requestQuiet();
    else wakeLock.release();
  };
  const holdAwake = () => {
    if (awake) return;
    awake = true;
    doc.addEventListener('visibilitychange', onVisibility);
    onVisibility();
  };
  const sleep = () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    awake = false;
    wakeLock.release();
  };
  const drop = () => {
    dim.clear();
    sent = undefined;
    inflight = undefined;
    lastOp = undefined;
  };
  const unsubscribe = shell.onFeaturesChanged?.(() => api.shellReset());
  const onHide = () => api.dispose();
  const view = doc.defaultView;
  view?.addEventListener('pagehide', onHide);
  const viaShell = () => !latched && shell.has('brightness');

  const toOverlay = (target: Pick<BrightnessTarget, 'level' | 'rampMs'>) => {
    holdAwake();
    dim.set(target.level, target.rampMs);
  };
  const toShell = (target: Pick<BrightnessTarget, 'level' | 'rampMs'>) => {
    if (sent === target.level || inflight === target.level) return;
    dim.clear();
    const level = target.level;
    inflight = level;
    lastOp = level;
    void shell.brightness(level, target.rampMs).then((result) => {
      if (inflight === level) inflight = undefined;
      if (result.ok && !disposed && lastOp === level) sent = level;
      if (disposed || !latchesOverlay(result) || latched || !canSetBrightness(deviceType)) return;
      latched = true;
      sent = undefined;
      lastOp = undefined;
      void shell.brightness(null, 0);
      if (wanted) toOverlay(wanted);
    });
  };

  const api = {
    set(target: Pick<BrightnessTarget, 'level' | 'rampMs'>) {
      if (!canSetBrightness(deviceType)) return;
      wanted = target;
      if (viaShell()) toShell(target);
      else toOverlay(target);
    },
    /**
     * Wire to `featuresChanged` (every `ready` or `capabilities`). A reset shell has lost the level it
     * answered `ok` to, so the held target goes out again. `wanted`, the latch and the type gate stay.
     */
    shellReset() {
      // A new connection means native has forgotten the level, so a held `null` goes out again too.
      sent = undefined;
      inflight = undefined;
      if (wanted && !disposed && canSetBrightness(deviceType) && viaShell()) toShell(wanted);
    },
    /** A type switch: one that no longer owns the backlight loses the overlay; the shell restores its own. */
    setDeviceType(next: unknown) {
      deviceType = next;
      if (!canSetBrightness(next)) {
        wanted = null;
        if (lastOp !== undefined && lastOp !== null && !latched && shell.has('brightness'))
          void shell.brightness(null, 0);
        sleep();
        drop();
      }
    },
    /** Unmount, a non-screen route or `pagehide`: hands the backlight back, then lets go of the overlay and wake lock. */
    dispose() {
      if (disposed) return;
      disposed = true;
      wanted = null;
      if (lastOp !== undefined && lastOp !== null && !latched && shell.has('brightness'))
        void shell.brightness(null, 0);
      view?.removeEventListener('pagehide', onHide);
      unsubscribe?.();
      sleep();
      drop();
    },
  };
  return api;
}
