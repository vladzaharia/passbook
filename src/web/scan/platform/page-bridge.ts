import { flushDeviceModeHint } from './device-mode-hint.ts';
import { createNativeShell, PAGE_SHELL_FEATURES } from './native-shell.ts';
import { retryHello } from './native-shell-hello.ts';
import { logNativeCode } from './native-shell-log.ts';
import type { PageBridgeReader } from './page-bridge-reader.ts';
import { pageShellHooks, registerPageShell } from './page-shell.ts';
import { resetPower, setBattery, setThermalState } from './thermal-state.ts';

/** The bridge versions this page speaks. The app answers `ready` with the highest it shares. */
export const BRIDGE_VERSIONS = [1, 2] as const;
/** Additive `hello` features. Both sides ignore ones they do not know; the wire stays v2. */
export const BRIDGE_FEATURES = ['scanAck', 'scanSettle', ...PAGE_SHELL_FEATURES] as const;

export type { PageBridgeReader };

export interface NativeBridge {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}

let current: { bridge: ReturnType<typeof create>; handler: NativeBridge['onmessage'] } | null =
  null;

/** External-reader inventory: every attached reader keeps its own slots, so all take these. */
const INVENTORY = new Set(['readers', 'readerFound', 'readerPaired', 'readerError']);
const STALE = new Set(['busy', 'timeout', 'cancelled', 'readerApdu', 'readerCardGone']);
/**
 * The page's one native connection, for the page's lifetime: the handler, the shell (as `pageShell`),
 * hello and its retry, features and capabilities. The same native object with its handler in place returns
 * the same bridge. Another object, or a removed handler, reconnects: with readers attached the bridge is
 * rebound (hello, then the owner resumes), with none a fresh one replaces it. The newest attached reader
 * owns scans and tag reads; attaching ends the previous owner's tag read. `options.setTimeout` replaces the
 * bridge's timer, also on an existing bridge. A bfcache `pagehide` suspends the bridge (readers stay
 * attached) and `pageshow` reconnects it; any other `pagehide`, or `dispose()`, disconnects. Null outside
 * the native shell.
 */
export function connectPageBridge(
  native = (globalThis as { PassBookNative?: NativeBridge }).PassBookNative,
  options: { setTimeout?: (fn: () => void, ms: number) => unknown } = {},
) {
  if (!native) return null;
  if (current && options.setTimeout) current.bridge.setTimer(options.setTimeout);
  if (current?.bridge.suspended()) return current.bridge;
  if (current?.bridge.native() === native && native.onmessage === current.handler)
    return current.bridge;
  if (current && current.bridge.attached() > 0) {
    current.bridge.reconnect(native);
    return current.bridge;
  }
  current?.bridge.dispose();
  const bridge = create(native, options.setTimeout);
  current = { bridge, handler: native.onmessage };
  return bridge;
}

function create(initial: NativeBridge, initialTimer?: (fn: () => void, ms: number) => unknown) {
  let timerImpl = initialTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const timer = (fn: () => void, ms: number) => timerImpl(fn, ms);
  /** Until the app answers `ready`, everything but `hello` speaks v1. */
  let native = initial;
  let version: 1 | 2 = 1;
  let hellos = 0;
  /** Counts reconnects, so an older connection's hello retry stops. */
  let epoch = 0;
  let readies = 0;
  let live = true;
  /** Oldest first; the last is the owner. */
  const readers: PageBridgeReader[] = [];
  const send = (message: object) => {
    if (live) native.postMessage(JSON.stringify({ version, ...message }));
  };
  const each = (fn: (r: PageBridgeReader) => void) => {
    for (const r of [...readers]) if (readers.includes(r)) fn(r);
  };
  /** The last `ready` and `capabilities`, replayed to a reader that attaches without a new hello. */
  let lastReady: Record<string, unknown> | null = null;
  let lastCaps: Record<string, unknown> | null = null;
  /** The last `readers` list, sent on hello or change only: replayed to a late reader. */
  let lastReaders: Record<string, unknown> | null = null;
  const featureKey = () =>
    [...new Set(readers.flatMap((r) => [...(r.features?.() ?? [])]))].sort().join(',');
  let sentKey = '';
  const shell = createNativeShell(
    send,
    pageShellHooks({
      setTimeout: timer,
      crashReports: (reports) => readers.at(-1)?.shell?.crashReports?.(reports),
      deviceMode(event) {
        // Page-level: a customer or monitor screen has no reader, and its brightness cap still reads this.
        if (event.event === 'power') {
          setThermalState(event.thermalState);
          setBattery({ pct: event.pct, charging: event.charging });
        }
        each((r) => r.shell?.deviceMode?.(event));
      },
      featuresChanged: () => each((r) => r.shell?.featuresChanged?.()),
    }),
  );
  const hello = () => {
    if (!live) return;
    hellos++;
    const extra = new Set<string>();
    sentKey = featureKey();
    lastReaders = null;
    for (const r of readers) {
      for (const f of r.features?.() ?? []) extra.add(f);
      r.hello?.();
    }
    native.postMessage(
      JSON.stringify({
        version: 2,
        op: 'hello',
        versions: [...BRIDGE_VERSIONS],
        features: [...BRIDGE_FEATURES, ...extra],
      }),
    );
  };
  let first = true;
  /** The first hello waits for readers attached in the same task, so it lists their features. */
  const firstHello = () => {
    if (!first || !live) return;
    first = false;
    hello();
    const mine = epoch;
    retryHello(hello, () => readies > 0 || epoch !== mine, timer);
  };
  queueMicrotask(firstHello);

  const onMessage: NonNullable<NativeBridge['onmessage']> = ({ data }) => {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(data);
    } catch {
      logNativeCode('scan.native_shell_unparsed');
      return;
    }
    if (message?.version !== 1 && message?.version !== 2) return;
    if (message.event === 'ready' && message.version === 2) version = 2;
    // A message newer than the handshake is not from the app we agreed a version with.
    if (message.version > version) return;
    if (message.event === 'ready' || message.event === 'capabilities') {
      // A `ready` answering a retried hello is the same session: it must not end work begun since the first.
      const newSession = message.event === 'ready' && (readies++ === 0 || readies > hellos);
      if (newSession) shell.clear();
      if (message.event === 'ready') {
        lastReady = message;
        lastCaps = null;
      } else lastCaps = message;
      if (message.event === 'ready' || Array.isArray(message.features)) {
        shell.setFeatures(version >= 2 ? message.features : []);
        // A shell that no longer offers `power` leaves no stale heat or battery reading behind.
        if (
          !(version >= 2 && Array.isArray(message.features) && message.features.includes('power'))
        )
          resetPower();
        flushDeviceModeHint();
      }
      each((r) => r.state(message, newSession));
      return;
    }
    if (shell.handle(message)) return;
    if (INVENTORY.has(String(message.event))) {
      if (message.event === 'readers') lastReaders = message;
      each((r) => r.event(message, r === readers.at(-1)));
      return;
    }
    for (let i = readers.length - 1; i >= 0; i--) {
      if (readers[i]?.event(message, i === readers.length - 1)) return;
    }
    // A read already in flight keeps its own verdict; a stale tag end or reader-session event belongs to no reader now.
    if (STALE.has(String(message.event))) return;
    logNativeCode('scan.native_shell_unknown_event');
  };
  native.onmessage = onMessage;

  /** A bfcache `pagehide`: readers stay attached and the page reconnects on `pageshow`. */
  let suspending = false;
  let suspended = false;
  const teardown = () => {
    const keep = suspending;
    suspending = false;
    for (const r of [...readers].reverse()) r.end(r === readers.at(-1));
    shell.clear();
    resetPower();
    readies = Number.POSITIVE_INFINITY; // ends the hello retry
    live = false;
    if (native.onmessage === onMessage) native.onmessage = null;
    if (keep) {
      suspended = true;
      return;
    }
    readers.length = 0;
    globalThis.removeEventListener?.('pagehide', onHide);
    globalThis.removeEventListener?.('pageshow', onShow);
    if (current?.bridge === api) current = null;
  };
  let unregister = registerPageShell(shell, teardown);
  function dispose() {
    if (suspended) {
      suspended = false;
      teardown();
    } else unregister();
  }
  function onHide(event: Event) {
    suspending = (event as PageTransitionEvent).persisted === true;
    dispose();
    suspending = false;
  }
  /** A new connection to the app (bfcache restore, or another native object): the readers start over on it. */
  function reconnect(next: NativeBridge) {
    if (live) {
      // Via the registry: the old native gets `level: null`, teardown ends the readers, and the shell re-registers below.
      suspending = true;
      unregister();
      suspending = false;
    }
    shell.setFeatures([]);
    resetPower();
    if (suspended) unregister = registerPageShell(shell, teardown);
    suspended = false;
    live = true;
    native = next;
    epoch++;
    version = 1;
    hellos = 0;
    readies = 0;
    lastReady = null;
    lastCaps = null;
    lastReaders = null;
    first = true;
    native.onmessage = onMessage;
    if (current?.bridge === api) current.handler = onMessage;
    firstHello();
    readers.at(-1)?.resume();
  }
  function onShow(event: Event) {
    if (suspended && (event as PageTransitionEvent).persisted === true) reconnect(native);
  }
  globalThis.addEventListener?.('pagehide', onHide);
  globalThis.addEventListener?.('pageshow', onShow);

  const api = {
    shell,
    send,
    /** The negotiated wire version. */
    version: () => version,
    /** Sends a new hello, so a changed hello feature reaches the app. */
    setTimer(next: (fn: () => void, ms: number) => unknown) {
      timerImpl = next;
    },
    rehello() {
      if (first) return firstHello();
      hello();
      readers.at(-1)?.resume();
    },
    owner: (reader: PageBridgeReader) => live && readers.at(-1) === reader,
    attached: () => readers.length,
    suspended: () => suspended,
    native: () => native,
    reconnect,
    /** Returns the detach; detaching twice is a no-op. */
    attach(reader: PageBridgeReader): () => void {
      if (!live && !suspended) return () => undefined;
      const prev = readers.at(-1);
      readers.push(reader);
      prev?.yieldTag();
      const detach = () => {
        const at = readers.indexOf(reader);
        if (at < 0) return;
        const owner = at === readers.length - 1;
        readers.splice(at, 1);
        reader.end(owner);
        if (!live) return;
        // A hello only when the hello features changed: the app drops reader exchanges and tag sessions on it.
        const helloed = !first && readers.length > 0 && featureKey() !== sentKey;
        if (helloed) hello();
        // The app stops reading on hello: the owner resumes even when it was not the one detached.
        if (helloed || owner) readers.at(-1)?.resume();
      };
      if (!live) return detach;
      if (first) firstHello();
      else if (featureKey() !== sentKey) hello();
      else {
        // No new hello, so no new `ready`: hand the reader the state the others already have.
        if (lastReady) reader.state(lastReady, false);
        if (lastCaps) reader.state(lastCaps, false);
        if (lastReaders) reader.event(lastReaders, false);
      }
      reader.resume();
      return detach;
    },
    /** Disconnect: held brightness back, readers ended, handler off. A non-bfcache pagehide does the same. */
    dispose,
  };
  return api;
}
