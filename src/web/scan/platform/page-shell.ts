import type { NativeShellFeature } from '../../../shared/contracts/native-shell.ts';
import type { ShellResult } from './native-shell.ts';

type Source = {
  has(feature: NativeShellFeature): boolean;
  brightness(level: number | null, rampMs?: number): Promise<ShellResult>;
  clear(): void;
};
/** Not connected: the same refusal an app without the op gives, which latches the overlay. */
const NOT_CONNECTED: ShellResult = { ok: false, code: 'UNSUPPORTED' };

/** The connection's bridge: a replaced shell's gate stops by dropping its message handler. */
type Bridge = { onmessage: unknown };

let current: { source: Source; bridge: Bridge } | null = null;
const listeners = new Set<() => void>();
const waiting = new Set<() => void>();

/**
 * The page's one shell. A stable facade, not a subscription: a caller takes it at any time and every
 * call reads the instance connected now, so nobody wires a reconnect by hand. Not connected (plain web,
 * before connect, after disconnect) it has nothing and refuses.
 */
export const pageShell = {
  has: (feature: NativeShellFeature) => current?.source.has(feature) ?? false,
  /** Always settles: an op still waiting when its shell goes away answers not-connected. */
  brightness(level: number | null, rampMs = 0): Promise<ShellResult> {
    const source = current?.source;
    if (!source) return Promise.resolve(NOT_CONNECTED);
    return new Promise((resolve) => {
      const give = (result: ShellResult) => {
        waiting.delete(settle);
        resolve(result);
      };
      const settle = () => give(NOT_CONNECTED);
      waiting.add(settle);
      source.brightness(level, rampMs).then(give, settle);
    });
  },
  /** Each `ready` or `capabilities` of the connected shell; returns the unsubscribe. */
  onFeaturesChanged(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

function detach() {
  const old = current;
  current = null;
  if (!old) return;
  old.bridge.onmessage = null;
  old.source.clear();
  for (const settle of [...waiting]) settle();
}

/**
 * `connectNativeReader` registers the shell it made. A second one replaces the first: the old shell's
 * waiting ops settle as not-connected and its bridge handler is dropped, so one gate is live at most.
 */
export function registerPageShell(source: Source, bridge: Bridge) {
  detach();
  const entry = { source, bridge };
  current = entry;
  return {
    featuresChanged() {
      if (current === entry) for (const fn of [...listeners]) fn();
    },
    release() {
      if (current === entry) detach();
    },
  };
}

/** Tests: back to the unconnected state with no subscribers. */
export function resetPageShell() {
  detach();
  listeners.clear();
}

/** Registered shells: 0 or 1. */
export const livePageShells = () => (current ? 1 : 0);
