import type { NativeShellFeature } from '../../../shared/contracts/native-shell.ts';
import type { NativeShellHooks, ShellResult } from './native-shell.ts';

type Source = {
  has(feature: NativeShellFeature): boolean;
  brightness(level: number | null, rampMs?: number): Promise<ShellResult>;
};
type Bridge = { onmessage: unknown };
interface Entry {
  source: Source;
  bridge: Bridge;
  handler: unknown;
  teardown: () => void;
  /** Ops this entry's callers wait on. */
  waiting: Set<() => void>;
  /** The last non-null level sent through the facade: the backlight is handed back before the shell goes. */
  held: boolean;
}
/**
 * Not connected: transient, never `UNSUPPORTED`. A caller must not give up the shell for good because an
 * op was cut off by a disconnect; `latchesOverlay` ignores it and the next `ready` resends the level.
 */
const NOT_CONNECTED: ShellResult = { ok: false, code: 'TIMEOUT' };

let current: Entry | null = null;
let connects = 0;
const listeners = new Set<() => void>();

/**
 * The page's one shell. A stable facade, not a subscription: a caller takes it at any time and every
 * call reads the instance connected now, so nobody wires a reconnect by hand. Not connected (plain web,
 * before connect, after disconnect) it has nothing and answers not-connected.
 */
export const pageShell = {
  has: (feature: NativeShellFeature) => current?.source.has(feature) ?? false,
  /** Always settles, once: an op still waiting when its shell goes away answers not-connected. */
  brightness(level: number | null, rampMs = 0): Promise<ShellResult> {
    const entry = current;
    if (!entry) return Promise.resolve(NOT_CONNECTED);
    entry.held = level !== null;
    return new Promise((resolve) => {
      let done = false;
      const give = (result: ShellResult) => {
        if (done) return;
        done = true;
        entry.waiting.delete(settle);
        resolve(result);
      };
      const settle = () => give(NOT_CONNECTED);
      entry.waiting.add(settle);
      entry.source.brightness(level, rampMs).then(give, settle);
    });
  },
  /** Each `ready` or `capabilities` of the connected shell; returns the unsubscribe. */
  onFeaturesChanged(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/** The old reader goes whole: its backlight level back, waiting ops settled, its own disconnect, then its handler. */
function detach() {
  const old = current;
  current = null;
  if (!old) return;
  if (old.held && old.source.has('brightness')) void old.source.brightness(null, 0);
  for (const settle of [...old.waiting]) settle();
  old.teardown();
  // Only the old reader's own handler goes: a reader on the same bridge has set its own already.
  if (old.bridge.onmessage === old.handler) old.bridge.onmessage = null;
}

/**
 * `connectNativeReader` registers the shell it made, once `handler` is on `bridge`. A second one
 * replaces the first: `teardown` is the old reader's full disconnect. Returns the unregister.
 */
export function registerPageShell(
  source: Source,
  bridge: Bridge,
  handler: unknown,
  teardown: () => void,
) {
  detach();
  const entry: Entry = { source, bridge, handler, teardown, waiting: new Set(), held: false };
  current = entry;
  return () => {
    if (current === entry) detach();
  };
}

/**
 * Hooks for the shell `connectNativeReader` creates: its own op id prefix, so a late reply to an older
 * connection's op never matches one of this connection's, and `featuresChanged` also reaches subscribers.
 */
export function pageShellHooks(hooks: NativeShellHooks = {}): NativeShellHooks {
  return {
    ...hooks,
    idPrefix: `s${++connects}-`,
    featuresChanged() {
      hooks.featuresChanged?.();
      for (const fn of [...listeners]) fn();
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
