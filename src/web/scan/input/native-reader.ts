import { z } from 'zod';
import { NFC_READERS_FEATURE } from '../../../shared/contracts/reader-bridge.ts';
import { SHARED_SUN_CAPTURE } from '../../../shared/contracts/shared-sun-capture.ts';
import { canReadRecord, TAG_READ_RECORD } from '../../../shared/contracts/tag-record-capture.ts';
import { createNativeKeyBridge, KEY_PAGE_FEATURES } from '../platform/native-key-bridge.ts';
import type { NativeShellHooks } from '../platform/native-shell.ts';
import {
  connectPageBridge,
  type NativeBridge,
  type PageBridgeReader,
} from '../platform/page-bridge.ts';
import { createNativeCustomerDisplay } from './native-customer-display.ts';
import { parseNativeTag, Scan } from './native-reader-schemas.ts';
import { createNativeReaders, type NativeReadersDeps } from './native-readers.ts';
import {
  createNativeSettle,
  type DropReason,
  type ReaderOutcome,
  type ReadResult,
} from './native-settle.ts';
import { nfcOff } from './nfc-preference.ts';
import { createSharedCapture } from './shared-sun-capture.ts';
import type { RawRead } from './types.ts';

export const TAG_READ_MAX_MS = 60_000;
/** Across readers, so a tag id is never reused by another reader on the page. */
let tagSeq = 0;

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
    managedShared?(): boolean;
    keying?: {
      transportReady(transport: 'builtin' | 'usb'): boolean;
      /** The ready pass-through USB reader that keys, if any. */
      usbReader?(): string | null;
    };
  },
  bridge = (globalThis as { PassBookNative?: NativeBridge }).PassBookNative,
) {
  const page = connectPageBridge(bridge, { setTimeout: options.shell?.setTimeout });
  if (!page) return null;
  const version = () => page.version();
  /** The app named `scanAck` in its `features`; until then it is never sent one. */
  let appAcks = false;
  /** The app named `scanSettle`: it plays no buzz of its own on `result`, so the page may send `haptic`. */
  let appSettles = false;
  let tagFormats = false;
  let appFeatures: readonly string[] = [];
  let tagPending: string | null = null;
  /** Whether the page last asked this reader to `start`; the message is built when sent, from the current nfcOff and formats. */
  let wantStart = false;
  const runMessage = () => ({
    op: wantStart && !(tagFormats && version() >= 2 && nfcOff()) ? 'start' : 'stop',
    ...formats(),
  });
  const send = page.send;
  const haptic = (pattern: number[]) => send({ op: 'haptic', pattern });
  const shell = page.shell;
  const readers = options.readers
    ? createNativeReaders({ ...options.readers, send, now: Date.now })
    : null;
  const keys = options.keying ? createNativeKeyBridge({ send, ...options.keying }) : null;
  const customer = createNativeCustomerDisplay(send);
  const sendResult = (id: string, outcome: ReaderOutcome) => {
    send({ op: 'result', id, outcome });
  };
  /** `revise` and `dropped` go only to an app that listed `scanSettle`; others get today's answers. */
  const settles = () => version() >= 2 && appAcks && appSettles;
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
  /**
   * Closes the open `tagRead` one-shot. Both apps end it only on `tagCancel{id}`; `tagSessionEnd` belongs
   * to a `tagSession` and is ignored for a `tag-N` id, which would leave the iOS sheet open.
   */
  const endTag = () => {
    if (tagPending) send({ op: 'tagCancel', id: tagPending });
    tagPending = null;
  };
  const shared =
    options.managedShared &&
    createSharedCapture({
      owns: () => page.owner(reader),
      eligible: () => options.managedShared?.() === true && version() === 2 && !nfcOff(),
      send,
      suspend() {
        endTag();
        keys?.resetBuiltin();
        send({ op: 'stop', ...formats() });
      },
      resume: () => {
        if (!shared?.pending()) send(runMessage());
      },
    });
  const toApp = (start: boolean) => {
    wantStart = start;
    if (page.owner(reader) && !shared?.pending()) send(runMessage());
  };
  /**
   * Scan-input ops (start, stop, tagRead, readNfc) go only while this reader owns the bridge. Shared with
   * the page shell and the customer display, so left ungated: customerStatus and customerBranding (the
   * display outlives the scanning reader), result and dropped (answers to reads this reader already took),
   * haptic (feedback for those answers) and brightness (the page shell's, not a reader's).
   */
  const reader: PageBridgeReader = {
    features: () => [
      TAG_READ_RECORD,
      ...(options.managedShared?.() ? [SHARED_SUN_CAPTURE] : []),
      ...(readers && (options.advertiseReaders?.() ?? true) ? [NFC_READERS_FEATURE] : []),
      ...(keys ? KEY_PAGE_FEATURES : []),
    ],
    /** The app drops the reads it was gating on hello and never answers them; settling them later would be wrong. */
    hello() {
      shared?.reset();
      settle.clear();
      readers?.reset();
      keys?.reset();
    },
    shell: options.shell,
    state(message, newSession) {
      const v2 = version() >= 2;
      if (newSession) {
        shared?.reset();
        readers?.reset();
        keys?.reset();
      }
      if (message.event === 'ready' || Array.isArray(message.features)) {
        appFeatures = v2 && Array.isArray(message.features) ? message.features : [];
        shared?.update(version(), appFeatures);
        keys?.setFeatures(v2 ? message.features : []);
        readers?.setFeatures(v2 ? message.features : []);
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
      const announce = customer.capabilities(capabilities.data);
      options.capabilities?.(capabilities.data);
      announce();
    },
    event(message, owner) {
      if (shared?.event(message)) return true;
      if (shared?.pending() && (message.event === 'scan' || message.event === 'readerCard')) {
        shared.stop();
        return true;
      }
      if (message.event === 'timeout' || message.event === 'cancelled') {
        // A tag read that is not this reader's open one (a detached reader's, or one already ended) is not ours.
        const tagId = typeof message.id === 'string' && message.id.startsWith('tag-');
        // Otherwise it belongs to the reader tracking that native id, or any open read when it names none.
        const mine =
          typeof message.id === 'string'
            ? settle.has(message.id)
            : tagPending !== null || settle.unanswered().length > 0;
        if (tagId ? message.id !== tagPending : !mine) return false;
        // A `cancelled` naming the one-shot tag read ends that read only; a barcode check in flight stays.
        if (!tagId) cancel();
        if (tagPending) {
          tagPending = null;
          options.tagEnded?.(message.event);
        }
        return true;
      }
      if (keys?.handle(message)) return true;
      if (readers?.handle(message)) return true;
      if (!owner || message.event !== 'scan') return false;
      const parsed = Scan.safeParse(message);
      if (!parsed.success) return true;
      const scan = parsed.data;
      // Receipt, before any verdict, only to an app that advertised it: it frees its gate on this.
      if (appAcks) send({ op: 'scanAck', id: scan.id });
      if (scan.source === 'nfc-tag') {
        // Tags need bridge v2. A v1 app never sends one, and a stray one is refused, not read.
        if (version() < 2) {
          sendResult(scan.id, 'error');
          return true;
        }
        tagPending = null;
        const tag = parseNativeTag(scan.tag);
        if (
          !tag ||
          (tag.record &&
            (tag.record.location !== 'type2' || !canReadRecord(appFeatures, tag.record.location)))
        ) {
          sendResult(scan.id, 'error');
          return true;
        }
        answerRead(scan.id, options.read({ method: 'nfc', tag }));
        return true;
      }
      if (scan.source === 'apple-vas') {
        sendResult(scan.id, 'error');
        options.unsupported();
        return true;
      }
      answerRead(scan.id, options.read({ method: scan.method ?? 'wedge', code: scan.value }));
      return true;
    },
    yieldTag() {
      shared?.stop();
      // A key tap wait ends as `tagSessionEnd{op id}`: `tagCancel` closes only the `tagRead` one-shot.
      keys?.resetBuiltin();
      if (!tagPending) return;
      endTag();
      options.tagEnded?.('cancelled');
    },
    resume: () => {
      if (!shared?.pending()) send(runMessage());
    },
    end(owner) {
      shared?.reset();
      endTag();
      cancel();
      keys?.reset();
      readers?.stop();
      readers?.reset();
      if (owner) send({ op: 'stop', ...formats() });
      customer.reset();
    },
  };
  const formats = () => (version() >= 2 && tagFormats ? { formats: ['wallet-vas', 'tag'] } : {});
  const detach = page.attach(reader);
  return {
    /** Sign-in, settings, windows, lock task and crash-report acks; no-ops the app did not advertise. */
    shell,
    /** External readers, when the page wired them. */
    readers,
    /** The app's `features` from its last `ready` or `capabilities`. */
    features: (): readonly string[] => appFeatures,
    shared,
    compactBridge: () => (shared?.pending() ? null : (keys?.compactBridge() ?? null)),
    keyBridge: (transport: 'builtin' | 'usb') =>
      shared?.pending() ? null : (keys?.bridge(transport) ?? null),
    /** Sends a new hello, so a changed `advertiseReaders` answer reaches the app. */
    rehello: page.rehello,
    /** The app speaks v2: tags can be read. */
    tags: () => version() >= 2,
    /** Continuous tag reading with `start`/`stop` (Android). Takes effect on the next `start`. */
    setTagReading(on: boolean) {
      tagFormats = on;
    },
    /** One tag read, for readers that open a sheet per read (iOS). Null when the app is v1 or a newer reader owns tags. */
    tagRead(prompt: string, timeoutMs = TAG_READ_MAX_MS): string | null {
      if (version() < 2 || !page.owner(reader) || shared?.pending()) return null;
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
    start: () => toApp(true),
    /** The verdict for a tracked read: `result` once, then `revise` when it changes. */
    result: settle.answer,
    /** End a tracked read that got no verdict. */
    dropped: (inputId: string, reason: DropReason) => settle.drop(inputId, reason),
    /** Input ids sent to the app that have no terminal yet. */
    unanswered: settle.unanswered,
    customerStatus: customer.status,
    customerBranding: customer.branding,
    readNfc: () => {
      if (page.owner(reader) && !shared?.pending()) send({ op: 'nfcRead' });
    },
    stop: () => {
      shared?.stop();
      cancel();
      readers?.stop();
      tagPending = null;
      toApp(false);
      customer.reset();
    },
    /** Detaches this reader; the page bridge, its shell and other readers stay. */
    dispose: detach,
  };
}
