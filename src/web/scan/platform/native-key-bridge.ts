import { TAG_HOLD_FEATURE } from '../../../shared/contracts/nfc-tag-writes.ts';
import {
  NFC_READERS_FEATURE,
  READER_HOLD_FEATURE,
  transportAllows,
} from '../../../shared/contracts/reader-bridge.ts';
import {
  TAG_PROGRAM_FEATURE,
  TAG_WRITE_FEATURE,
  TAG_WRITE_RECORD_FEATURE,
  TagProgramEventSchema,
} from '../../../shared/contracts/tag-program-bridge.ts';
import { TAG_READ_RECORD } from '../../../shared/contracts/tag-record-capture.ts';
import { TAG_BLANK_LIFT_FEATURE } from '../tag-job/caps.ts';
import type { CompactBridge } from '../tag-job/perform-compact.ts';
import type { BridgeStep, KeyBridge } from '../tag-job/perform-key.ts';
import { createReaderKeyBridge } from './native-key-bridge-reader.ts';
import { asHold, refusedUnknown, relayStep } from './native-key-steps.ts';
import { logNativeCode } from './native-shell-log.ts';

/** Page features the shell needs before it will relay a keying session. */
export const KEY_PAGE_FEATURES = [
  TAG_PROGRAM_FEATURE,
  TAG_HOLD_FEATURE,
  TAG_WRITE_FEATURE,
  TAG_WRITE_RECORD_FEATURE,
] as const;

/** The sheet's own wait: a short backstop for a shell that cannot end a waiting session. */
const OPEN_MS = 30_000;
const OP_MS = 15_000;
const ORPHANS_MAX = 16;

/** What one op ends as. `null` is no answer in time. */
type Answer = Record<string, unknown> | null;
interface Pending {
  session?: string;
  done(answer: Answer): void;
}

export interface NativeKeyBridgeDeps {
  send(op: Record<string, unknown>): void;
  /** Whether the transport's source is present: built-in NFC, or a `readerHold` USB reader. */
  transportReady(transport: 'builtin' | 'usb'): boolean;
  /** The id of the ready, pass-through USB reader that keys, if any. */
  usbReader?(): string | null;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

/**
 * The page side of the blank-keying lift: the built-in tag-program ops, or for USB the reader-bridge ops
 * (`native-key-bridge-reader.ts`). Feed it app messages with `handle`. Fail closed: a missing, malformed or
 * unexpected answer is a refusal, never a success. Frames and answers can carry key material, so nothing from
 * them is logged: only a stable code.
 */
export function createNativeKeyBridge(deps: NativeKeyBridgeDeps) {
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const pending = new Map<string, Pending>();
  /** Open ops the page gave up on: a late answer for one must end the shell's session. */
  const orphans = new Set<string>();
  const ended = new Set<string>();
  let seq = 0;
  let features: readonly string[] = [];
  const usb = createReaderKeyBridge({
    send: deps.send,
    reader: () => deps.usbReader?.() ?? null,
    setTimeout: setT,
    clearTimeout: clearT,
  });

  const start = (op: Record<string, unknown>, session: string | undefined, ms: number) => {
    const id = `key-${++seq}`;
    const answer = new Promise<Answer>((resolve) => {
      const timer = setT(() => finish(null), ms);
      const finish = (a: Answer) => {
        if (!pending.delete(id)) return;
        clearT(timer);
        resolve(a);
      };
      pending.set(id, { session, done: finish });
      deps.send({ ...op, id, ...(session ? { session } : {}) });
    });
    return { id, answer };
  };
  const ask = (op: Record<string, unknown>, session: string | undefined, ms: number) =>
    start(op, session, ms).answer;
  const orphan = (id: string) => {
    orphans.add(id);
    if (orphans.size > ORPHANS_MAX) orphans.delete(orphans.values().next().value as string);
  };

  /** The step a non-answer or an answer of the wrong kind ends as. */
  const stop = (a: Answer, partial?: string[]): BridgeStep<never> | null => {
    if (a === null) return { type: 'lost' };
    if (a.event === 'tagLost') return { type: 'lost', ...(partial?.length ? { partial } : {}) };
    if (a.event === 'tagHoldFailed') return { type: 'refused', code: asHold(a.code) };
    return null;
  };

  /**
   * The one place a tap wait is cancelled before any tag: `tagCancel` ends only the one-shot `tagRead`, so the
   * waiting session is ended by its op id, which is its session id until a tag is held. The shell later
   * answers `tagLost{session: id}` (swallowed in `handle`), or a `tagSession` that is ended by its minted id.
   */
  const cancelOpenSheet = (id: string) => {
    if (ended.has(id)) return;
    ended.add(id);
    orphan(id);
    deps.send({ op: 'tagSessionEnd', session: id });
  };

  const makeBuiltin = (): KeyBridge & { compact: CompactBridge } => {
    const end = (session: string) => {
      if (ended.has(session)) return;
      ended.add(session);
      deps.send({ op: 'tagSessionEnd', session });
    };
    /** One tap on a read session: the tag, or why there is none. */
    const tap = async (prompt: string, signal: AbortSignal) => {
      if (signal.aborted) return { type: 'aborted' } as const;
      const { id, answer } = start(
        { op: 'tagSession', prompt, timeoutMs: OPEN_MS, intent: 'read' },
        undefined,
        OPEN_MS + 5_000,
      );
      const onAbort = () => {
        cancelOpenSheet(id);
        pending.get(id)?.done({ event: 'cancelled' });
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const a = await answer;
      signal.removeEventListener('abort', onAbort);
      if (a?.event === 'cancelled') return { type: 'aborted' } as const;
      if (a === null) {
        // The page timer fired first: a tag shown later still has a session to end.
        cancelOpenSheet(id);
        return { type: 'timeout' } as const;
      }
      if (a.event === 'timeout') return { type: 'timeout' } as const;
      const parsed = TagProgramEventSchema.safeParse(a);
      if (!parsed.success || parsed.data.event !== 'tagSession')
        return { type: 'timeout' } as const;
      return { type: 'tag', session: parsed.data.session, read: parsed.data.tag } as const;
    };
    return {
      transport: 'builtin',
      compact: {
        open: (signal) => tap('Hold the blank Test tag to the device', signal),
        async hold(session, hold, expiresAt) {
          const raw = await ask(
            { op: 'tagSessionHold', hold, expiresAt, intent: 'write' },
            session,
            OP_MS,
          );
          const parsed = TagProgramEventSchema.safeParse(raw);
          return (
            parsed.success &&
            parsed.data.event === 'tagSessionHold' &&
            parsed.data.intent === 'write' &&
            parsed.data.session === session &&
            parsed.data.lock === 'none'
          );
        },
        relay: (session) => async (frames) => {
          const raw = await ask({ op: 'tagCommand', frames }, session, OP_MS);
          const parsed = TagProgramEventSchema.safeParse(raw);
          if (
            !parsed.success ||
            parsed.data.event !== 'tagCommand' ||
            parsed.data.session !== session ||
            parsed.data.refused ||
            parsed.data.responses.length !== frames.length
          )
            return null;
          return parsed.data.responses;
        },
        end,
      },
      async open({ signal }) {
        const r = await tap('Hold the blank tag to the device', signal);
        if (r.type !== 'tag') return r;
        if (!r.read.uid) {
          end(r.session);
          return { type: 'timeout' };
        }
        return { type: 'tag', session: r.session, uid: r.read.uid.toUpperCase() };
      },
      async hold(session, hold, expiresAt) {
        const a = await ask(
          { op: 'tagSessionHold', hold, expiresAt, intent: 'program' },
          session,
          OP_MS,
        );
        const parsed = TagProgramEventSchema.safeParse(a);
        if (
          parsed.success &&
          parsed.data.event === 'tagSessionHold' &&
          parsed.data.intent === 'program' &&
          parsed.data.session === session
        )
          return { type: 'ok', value: true };
        return stop(a) ?? refusedUnknown();
      },
      async apdu(session, apdus) {
        const a = await ask({ op: 'apdu', apdus }, session, OP_MS);
        if (a?.event !== 'apdu' || a.session !== session) return stop(a) ?? refusedUnknown();
        const parsed = TagProgramEventSchema.safeParse(a);
        if (!parsed.success || parsed.data.event !== 'apdu') return refusedUnknown();
        return relayStep(parsed.data.responses, apdus.length, parsed.data.refused);
      },
      async readBack(session, signal) {
        // The shell holds one tag session at a time: the program session ends, the read is a fresh tap.
        end(session);
        const r = await tap('Hold the tag again to check it', signal);
        if (r.type !== 'tag') return { type: 'lost' };
        end(r.session);
        // A tag with no URL cannot carry the SUN the server checks: lost here saves a round trip.
        if (r.read.ndef?.type !== 'U') return { type: 'lost' };
        return { type: 'ok', value: r.read };
      },
      end,
    };
  };

  const resetBuiltin = () => {
    const open = [...pending].filter(([, p]) => !p.session).map(([id]) => id);
    const all = [...pending.values()];
    orphans.clear();
    ended.clear();
    // Sent now, not when the waiting op resolves: a hello's resume sends `start` straight after this.
    for (const id of open) cancelOpenSheet(id);
    for (const p of all) {
      if (p.session && !ended.has(p.session)) {
        ended.add(p.session);
        deps.send({ op: 'tagSessionEnd', session: p.session });
      }
      // A tap wait ended by reset was cancelled by us: no tag was seen and the page timer did not fire.
      p.done(p.session ? null : { event: 'cancelled' });
    }
  };

  return {
    /** The page features this bridge needs in `hello`. */
    pageFeatures: KEY_PAGE_FEATURES,
    /** Null unless the shell lists the lift and the transport's source is present. */
    bridge(transport: 'builtin' | 'usb'): KeyBridge | null {
      if (!transportAllows('key', transport)) return null;
      const has = (f: string) => features.includes(f);
      if (!has(TAG_BLANK_LIFT_FEATURE) || !has(TAG_PROGRAM_FEATURE)) return null;
      if (!deps.transportReady(transport)) return null;
      if (transport === 'builtin') return has(TAG_HOLD_FEATURE) ? makeBuiltin() : null;
      return has(NFC_READERS_FEATURE) && has(READER_HOLD_FEATURE) ? usb.bridge() : null;
    },
    compactBridge(): CompactBridge | null {
      if (
        !deps.transportReady('builtin') ||
        ![...KEY_PAGE_FEATURES, TAG_READ_RECORD].every((f) => features.includes(f))
      )
        return null;
      return makeBuiltin().compact;
    },
    /** The app's `features` from `ready` or `capabilities`. */
    setFeatures(list: unknown) {
      features = Array.isArray(list) ? list.filter((f) => typeof f === 'string') : [];
    },
    /** Ends every op still waiting, as the app is gone (new `ready`). */
    reset() {
      resetBuiltin();
      usb.reset();
    },
    /** Ends only the built-in NFC sessions: another reader took the antenna, USB keying does not contend. */
    resetBuiltin,
    /** True when the message answers a keying op. Anything else is left to the other handlers. */
    handle(message: Record<string, unknown>): boolean {
      if (usb.handle(message)) return true;
      const id = typeof message.id === 'string' ? message.id : undefined;
      const session = typeof message.session === 'string' ? message.session : undefined;
      if (message.event === 'tagLost' && session) {
        let any = false;
        for (const p of [...pending.values()]) {
          if (p.session !== session) continue;
          p.done(message);
          any = true;
        }
        // The expected end of an open the page cancelled.
        if (orphans.delete(session)) any = true;
        return any;
      }
      if (id && orphans.has(id)) {
        if (message.event === 'tagSession' && session) {
          // A tag shown after the cancel: its minted session is ended, the tag is not used.
          deps.send({ op: 'tagSessionEnd', session });
          ended.add(session);
          return true;
        }
        orphans.delete(id);
        return true;
      }
      const p = id ? pending.get(id) : undefined;
      // A late `timeout` or `cancelled` for a key op that already ended is the key bridge's, not a barcode's.
      if (!p) return id?.startsWith('key-') === true;
      if (typeof message.event !== 'string') {
        logNativeCode('scan.native_key_malformed');
        p.done({ event: 'malformed' });
        return true;
      }
      p.done(message);
      return true;
    },
  };
}
