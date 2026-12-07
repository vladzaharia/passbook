import { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { NFC_READERS_FEATURE } from '../../../shared/contracts/reader-bridge.ts';
import { flushDeviceModeHint } from '../platform/device-mode-hint.ts';
import { createNativeKeyBridge, KEY_PAGE_FEATURES } from '../platform/native-key-bridge.ts';
import {
  createNativeShell,
  type NativeShellHooks,
  PAGE_SHELL_FEATURES,
} from '../platform/native-shell.ts';
import { retryHello } from '../platform/native-shell-hello.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { CustomerBranding, CustomerDisplay, Scan } from './native-reader-schemas.ts';
import { createNativeReaders, type NativeReadersDeps } from './native-readers.ts';
import {
  createNativeSettle,
  type DropReason,
  type ReaderOutcome,
  type ReadResult,
} from './native-settle.ts';
import { nfcOff } from './nfc-preference.ts';
import type { RawRead } from './types.ts';

/** The bridge versions this page speaks. The app answers `ready` with the highest it shares. */
export const BRIDGE_VERSIONS = [1, 2] as const;
export const TAG_READ_MAX_MS = 60_000;
/** Additive `hello` features. Both sides ignore ones they do not know; the wire stays v2. */
export const BRIDGE_FEATURES = ['scanAck', 'scanSettle', ...PAGE_SHELL_FEATURES] as const;

interface Bridge {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}
type CustomerDisplayStatus =
  | 'ready'
  | 'checking'
  | 'accepted'
  | 'checkedOut'
  | 'rejected'
  | 'failed';
/** Receipt is acknowledged at once (`scanAck`); acceptance only after this exact read receives a server verdict. */
export function connectNativeReader(
  options: {
    /** A read the rescan must stamp first answers once it has. */
    read(read: RawRead): ReadResult | Promise<ReadResult>;
    /** Run the page's answer step on the current state: a verdict reached during `read` is owed now. */
    settleNow?(): void;
    cancelled(inputId: string): void;
    unsupported(): void;
    capabilities?(value: Record<string, unknown>): void;
    /** The handshake settled whether the app takes v2 haptics (`scanAck` and `scanSettle` listed). */
    settleReady?(on: boolean, haptic: (pattern: number[]) => void): void;
    /** A one-shot `tagRead` ended without a tag (sheet cancelled or timed out). */
    tagEnded?(why: 'cancelled' | 'timeout'): void;
    shell?: NativeShellHooks;
    /** External NFC readers (`nfcReaders`): listed in `hello` only when given. */
    readers?: Omit<NativeReadersDeps, 'send' | 'now'>;
    /** Whether this device may use a reader; asked at each hello. Default yes. */
    advertiseReaders?(): boolean;
    keying?: { transportReady(transport: 'builtin' | 'usb'): boolean };
  },
  bridge = (globalThis as { PassBookNative?: Bridge }).PassBookNative,
) {
  if (!bridge) return null;
  /** Until the app answers `ready`, everything but `hello` speaks v1. */
  let version: 1 | 2 = 1;
  /** The app named `scanAck` in its `features`; until then it is never sent one. */
  let appAcks = false;
  let hellos = 0;
  let readies = 0;
  /** The app named `scanSettle`: it plays no buzz of its own on `result`, so the page may send `haptic`. */
  let appSettles = false;
  let tagFormats = false;
  let tagSeq = 0;
  let tagPending: string | null = null;
  const send = (message: object) => bridge.postMessage(JSON.stringify({ version, ...message }));
  const haptic = (pattern: number[]) => send({ op: 'haptic', pattern });
  const shell = createNativeShell(send, options.shell);
  const readers = options.readers
    ? createNativeReaders({ ...options.readers, send, now: Date.now })
    : null;
  const keys = options.keying ? createNativeKeyBridge({ send, ...options.keying }) : null;
  let customerDisplayAvailable = false;
  let lastCustomerStatus: {
    status: CustomerDisplayStatus;
    inputId: string | null;
  } = { status: 'ready', inputId: null };
  let customerBranding: z.infer<typeof CustomerBranding> | null = null;
  let customerSound = false;
  let sentBranding: string | null = null;
  const syncCustomerBranding = () => {
    if (!customerDisplayAvailable || !customerBranding) return false;
    const serialized = JSON.stringify([customerBranding, customerSound]);
    if (serialized === sentBranding) return false;
    send({ op: 'customerBranding', branding: customerBranding, sound: customerSound });
    sentBranding = serialized;
    return true;
  };
  const sendResult = (id: string, outcome: ReaderOutcome) => {
    send({ op: 'result', id, outcome });
  };
  /** `revise` and `dropped` go only to an app that listed `scanSettle`; others get today's answers. */
  const settles = () => version >= 2 && appAcks && appSettles;
  const settle = createNativeSettle(send, settles);
  const answerRead = (nativeId: string, pending: ReadResult | Promise<ReadResult>) => {
    if (pending instanceof Promise) {
      void pending.then(
        (r) => answerRead(nativeId, r),
        () => sendResult(nativeId, 'error'),
      );
      return;
    }
    const result = pending;
    if ('error' in result) sendResult(nativeId, 'error');
    else if ('drop' in result) settle.dropNative(nativeId, result.drop);
    else {
      settle.track(result.track, nativeId);
      options.settleNow?.();
    }
  };
  const cancel = () => {
    for (const inputId of settle.takeAll()) options.cancelled(inputId);
  };
  const onMessage: NonNullable<Bridge['onmessage']> = ({ data }) => {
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
      if (newSession) {
        shell.clear();
        readers?.reset();
        keys?.reset();
      }
      if (message.event === 'ready' || Array.isArray(message.features)) {
        keys?.setFeatures(version >= 2 ? message.features : []);
        shell.setFeatures(version >= 2 ? message.features : []);
        readers?.setFeatures(version >= 2 ? message.features : []);
        flushDeviceModeHint();
      }
      if (Array.isArray(message.features)) {
        appAcks = message.features.includes('scanAck');
        appSettles = message.features.includes('scanSettle');
      } else if (message.event === 'ready') {
        appAcks = false;
        appSettles = false;
      }
      if (newSession) settle.clear();
      options.settleReady?.(settles(), haptic);
      const capabilities = z.record(z.string(), z.unknown()).safeParse(message.capabilities);
      if (!capabilities.success) return;
      const display = CustomerDisplay.safeParse(capabilities.data.customerDisplay);
      const wasAvailable = customerDisplayAvailable;
      customerDisplayAvailable =
        display.success && display.data.supported && display.data.available;
      if (!wasAvailable && customerDisplayAvailable) sentBranding = null;
      options.capabilities?.(capabilities.data);
      if (!wasAvailable && customerDisplayAvailable && lastCustomerStatus.status !== 'ready')
        send({ op: 'customerStatus', status: lastCustomerStatus.status });
      syncCustomerBranding();
      return;
    }
    if (keys?.handle(message)) return;
    if (message.event === 'timeout' || message.event === 'cancelled') {
      // A `cancelled` naming the one-shot tag read ends that read only; a barcode check in flight stays.
      if (!(message.event === 'cancelled' && tagPending && message.id === tagPending)) cancel();
      if (tagPending) {
        tagPending = null;
        options.tagEnded?.(message.event);
      }
      return;
    }
    if (readers?.handle(message) || shell.handle(message)) return;
    // A read already in flight keeps its own verdict; the toggle stays tappable.
    if (message.event === 'busy') return;
    if (message.event !== 'scan') {
      logNativeCode('scan.native_shell_unknown_event');
      return;
    }
    const parsed = Scan.safeParse(message);
    if (!parsed.success) return;
    const scan = parsed.data;
    // Receipt, before any verdict, only to an app that advertised it: it frees its gate on this.
    if (appAcks) send({ op: 'scanAck', id: scan.id });
    if (scan.source === 'nfc-tag') {
      // Tags need bridge v2. A v1 app never sends one, and a stray one is refused, not read.
      if (version < 2) {
        sendResult(scan.id, 'error');
        return;
      }
      tagPending = null;
      const tag: TagRead = {
        ...(scan.tag.uid ? { uid: scan.tag.uid.toLowerCase() } : {}),
        ...(scan.tag.uidRandom !== undefined ? { uidRandom: scan.tag.uidRandom } : {}),
        tech: scan.tag.tech,
        ...(scan.tag.ndef ? { ndef: scan.tag.ndef } : {}),
        source: 'native',
      };
      answerRead(scan.id, options.read({ method: 'nfc', tag }));
      return;
    }
    if (scan.source === 'apple-vas') {
      sendResult(scan.id, 'error');
      options.unsupported();
      return;
    }
    answerRead(scan.id, options.read({ method: scan.method ?? 'wedge', code: scan.value }));
  };
  bridge.onmessage = onMessage;
  const hello = () => {
    hellos++;
    readers?.reset();
    bridge.postMessage(
      JSON.stringify({
        version: 2,
        op: 'hello',
        versions: [...BRIDGE_VERSIONS],
        features: [
          ...BRIDGE_FEATURES,
          ...(readers && (options.advertiseReaders?.() ?? true) ? [NFC_READERS_FEATURE] : []),
          ...(keys ? KEY_PAGE_FEATURES : []),
        ],
      }),
    );
  };
  hello();
  retryHello(
    hello,
    () => readies > 0,
    options.shell?.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
  );
  send({ op: 'stop' });
  const formats = () => (version >= 2 && tagFormats ? { formats: ['wallet-vas', 'tag'] } : {});
  return {
    /** Sign-in, settings, windows, lock task and crash-report acks; no-ops the app did not advertise. */
    shell,
    /** External readers, when the page wired them. */
    readers,
    keyBridge: (transport: 'builtin' | 'usb') => keys?.bridge(transport) ?? null,
    /** Sends a new hello, so a changed `advertiseReaders` answer reaches the app. */
    rehello: hello,
    /** The app speaks v2: tags can be read. */
    tags: () => version >= 2,
    /** Continuous tag reading with `start`/`stop` (Android). Takes effect on the next `start`. */
    setTagReading(on: boolean) {
      tagFormats = on;
    },
    /** One tag read, for readers that open a sheet per read (iOS). Null when the app is v1. */
    tagRead(prompt: string, timeoutMs = TAG_READ_MAX_MS): string | null {
      if (version < 2) return null;
      if (tagPending) send({ op: 'tagCancel', id: tagPending });
      tagPending = `tag-${++tagSeq}`;
      send({
        op: 'tagRead',
        id: tagPending,
        prompt,
        timeoutMs: Math.min(timeoutMs, TAG_READ_MAX_MS),
      });
      return tagPending;
    },
    tagCancel() {
      if (!tagPending) return;
      send({ op: 'tagCancel', id: tagPending });
      tagPending = null;
    },
    /** A buzz at the negotiated version. */
    haptic,
    /** An NFC the person turned off sends `stop` with the same formats, so a page `start` never restarts it. */
    start: () =>
      send({ op: tagFormats && version >= 2 && nfcOff() ? 'stop' : 'start', ...formats() }),
    /** The verdict for a tracked read: `result` once, then `revise` when it changes. */
    result: settle.answer,
    /** End a tracked read that got no verdict. */
    dropped: (inputId: string, reason: DropReason) => settle.drop(inputId, reason),
    /** Input ids sent to the app that have no terminal yet. */
    unanswered: settle.unanswered,
    customerStatus(status: CustomerDisplayStatus, inputId: string | null = null) {
      const terminal = ['accepted', 'checkedOut', 'rejected', 'failed'].includes(
        lastCustomerStatus.status,
      );
      if (status === 'ready' && terminal) {
        lastCustomerStatus = { status, inputId: null };
        return false;
      }
      if (lastCustomerStatus.status === status && lastCustomerStatus.inputId === inputId)
        return false;
      lastCustomerStatus = { status, inputId };
      if (!customerDisplayAvailable) return false;
      send({ op: 'customerStatus', status });
      return true;
    },
    /** `sound` is the Screen's Sound setting; always sent as a boolean, since the display keeps the last value it was given. */
    customerBranding(value: unknown, sound = false) {
      const parsed = CustomerBranding.safeParse(value);
      if (!parsed.success) return false;
      customerBranding = parsed.data;
      customerSound = sound;
      return syncCustomerBranding();
    },
    readNfc: () => send({ op: 'nfcRead' }),
    stop: () => {
      cancel();
      readers?.stop();
      tagPending = null;
      send({ op: 'stop', ...formats() });
      lastCustomerStatus = { status: 'ready', inputId: null };
    },
    dispose: () => {
      if (bridge.onmessage !== onMessage) return;
      shell.clear();
      keys?.reset();
      cancel();
      readers?.stop();
      readers?.reset();
      send({ op: 'stop', ...formats() });
      readies = Number.POSITIVE_INFINITY; // ends the hello retry
      bridge.onmessage = null;
      lastCustomerStatus = { status: 'ready', inputId: null };
    },
  };
}
