import { flushDeviceModeHint } from './device-mode-hint.ts';
import { createNativeShell, type NativeShellHooks, PAGE_SHELL_FEATURES } from './native-shell.ts';
import { retryHello } from './native-shell-hello.ts';
import { logNativeCode } from './native-shell-log.ts';
import { pageShellHooks, registerPageShell } from './page-shell.ts';

/** The bridge versions this page speaks. The app answers `ready` with the highest it shares. */
export const BRIDGE_VERSIONS = [1, 2] as const;
/** Additive `hello` features. Both sides ignore ones they do not know; the wire stays v2. */
export const BRIDGE_FEATURES = ['scanAck', 'scanSettle', ...PAGE_SHELL_FEATURES] as const;

export interface NativeBridge {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}

/** One reader on the page bridge: the scanner loop, staff entry, a key bridge. */
export interface PageBridgeReader {
  /** At each hello: drop session state the app forgets on hello; returns extra hello features. */
  hello?(): readonly string[];
  /** `ready` or `capabilities`, after the bridge took the version, the features and the shell. */
  state(message: Record<string, unknown>, newSession: boolean): void;
  /** Any other app event, newest reader first; true when taken. Only the owner takes scans. */
  event(message: Record<string, unknown>, owner: boolean): boolean;
  /** A newer reader took the tag session: end this one's open session. */
  yieldTag(): void;
  /** This reader is the owner again: resend its start or stop. */
  resume(): void;
  /** Detached: end its own sessions; `owner` when the app's reading was its to stop. */
  end(owner: boolean): void;
  shell?: Pick<NativeShellHooks, 'crashReports' | 'deviceMode' | 'featuresChanged'>;
}

let current: {
  native: NativeBridge;
  bridge: ReturnType<typeof create>;
  handler: NativeBridge['onmessage'];
} | null = null;

/**
 * The page's one native connection, for the page's lifetime: the handler, the shell (as `pageShell`),
 * hello and its retry, features and capabilities. A second call with the same native object returns the
 * same bridge while its handler is in place; another object, or a handler someone removed, reconnects. Readers attach and detach; the newest attached reader
 * owns scans and tag sessions, and attaching ends the previous owner's tag session. It disconnects only
 * on `pagehide` or `dispose()`. Null outside the native shell.
 */
export function connectPageBridge(
  native = (globalThis as { PassBookNative?: NativeBridge }).PassBookNative,
  options: { setTimeout?: (fn: () => void, ms: number) => unknown } = {},
) {
  if (!native) return null;
  if (current?.native === native && native.onmessage === current.handler) return current.bridge;
  current?.bridge.dispose();
  const bridge = create(native, options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)));
  current = { native, bridge, handler: native.onmessage };
  return bridge;
}

function create(native: NativeBridge, timer: (fn: () => void, ms: number) => unknown) {
  /** Until the app answers `ready`, everything but `hello` speaks v1. */
  let version: 1 | 2 = 1;
  let hellos = 0;
  let readies = 0;
  let live = true;
  /** Oldest first; the last is the owner. */
  const readers: PageBridgeReader[] = [];
  const send = (message: object) => {
    if (live) native.postMessage(JSON.stringify({ version, ...message }));
  };
  const each = (fn: (r: PageBridgeReader) => void) => {
    for (const r of [...readers]) fn(r);
  };
  const shell = createNativeShell(
    send,
    pageShellHooks({
      setTimeout: timer,
      crashReports: (reports) => each((r) => r.shell?.crashReports?.(reports)),
      deviceMode: (event) => each((r) => r.shell?.deviceMode?.(event)),
      featuresChanged: () => each((r) => r.shell?.featuresChanged?.()),
    }),
  );
  const hello = () => {
    if (!live) return;
    hellos++;
    const extra = new Set<string>();
    for (const r of readers) for (const f of r.hello?.() ?? []) extra.add(f);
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
    retryHello(hello, () => readies > 0, timer);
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
      if (message.event === 'ready' || Array.isArray(message.features)) {
        shell.setFeatures(version >= 2 ? message.features : []);
        flushDeviceModeHint();
      }
      each((r) => r.state(message, newSession));
      return;
    }
    if (shell.handle(message)) return;
    for (let i = readers.length - 1; i >= 0; i--) {
      if (readers[i]?.event(message, i === readers.length - 1)) return;
    }
    // A read already in flight keeps its own verdict; a stale tag end belongs to no reader now.
    if (message.event === 'busy' || message.event === 'timeout' || message.event === 'cancelled')
      return;
    logNativeCode('scan.native_shell_unknown_event');
  };
  native.onmessage = onMessage;

  const teardown = () => {
    for (const r of [...readers].reverse()) r.end(r === readers.at(-1));
    readers.length = 0;
    shell.clear();
    readies = Number.POSITIVE_INFINITY; // ends the hello retry
    live = false;
    if (native.onmessage === onMessage) native.onmessage = null;
    globalThis.removeEventListener?.('pagehide', dispose);
    if (current?.native === native) current = null;
  };
  const unregister = registerPageShell(shell, teardown);
  function dispose() {
    unregister();
  }
  globalThis.addEventListener?.('pagehide', dispose);

  return {
    shell,
    send,
    /** The negotiated wire version. */
    version: () => version,
    /** Sends a new hello, so a changed hello feature reaches the app. */
    rehello: () => (first ? firstHello() : hello()),
    owner: (reader: PageBridgeReader) => live && readers.at(-1) === reader,
    attached: () => readers.length,
    /** Returns the detach; detaching twice is a no-op. */
    attach(reader: PageBridgeReader): () => void {
      if (!live) return () => undefined;
      readers.at(-1)?.yieldTag();
      readers.push(reader);
      // Like a fresh connect: the app answers with its features, and reading stops until the reader starts it.
      if (first) firstHello();
      else hello();
      reader.resume();
      return () => {
        const at = readers.indexOf(reader);
        if (at < 0) return;
        const owner = at === readers.length - 1;
        readers.splice(at, 1);
        reader.end(owner);
        if (owner) readers.at(-1)?.resume();
        if (readers.length > 0 && reader.hello) hello();
      };
    },
    /** Disconnect: held brightness back, readers ended, handler off. Pagehide does the same. */
    dispose,
  };
}
