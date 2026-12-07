import { TAG_HOLD_FEATURE } from '../../../shared/contracts/nfc-tag-writes.ts';
import {
  TAG_PROGRAM_FEATURE,
  TagProgramEventSchema,
} from '../../../shared/contracts/tag-program-bridge.ts';
import { TAG_BLANK_LIFT_FEATURE } from '../tag-job/caps.ts';
import type { BridgeStep, KeyBridge } from '../tag-job/perform-key.ts';
import type { HoldCode } from '../tag-job/runner-types.ts';
import { logNativeCode } from './native-shell-log.ts';

/** Page features the shell needs before it will relay a keying session. */
export const KEY_PAGE_FEATURES = [TAG_PROGRAM_FEATURE, TAG_HOLD_FEATURE] as const;

const OPEN_MS = 60_000;
const OP_MS = 15_000;
const HOLD_CODES: readonly string[] = [
  'HOLD_UNVERIFIED',
  'HOLD_UID_MISMATCH',
  'HOLD_INTENT_MISMATCH',
  'HOLD_EXPIRED',
  'SESSION_NOT_READ',
];
const UNKNOWN: HoldCode = 'HOLD_UNVERIFIED';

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
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

const asHold = (code: unknown): HoldCode =>
  typeof code === 'string' && HOLD_CODES.includes(code) ? (code as HoldCode) : UNKNOWN;

/**
 * The page side of the blank-keying lift over the shell's tag-program ops. Feed it app messages with
 * `handle`. Fail closed: a missing, malformed or unexpected answer is a refusal, never a success. Frames and
 * answers can carry key material, so nothing from them is logged: only a stable code.
 */
export function createNativeKeyBridge(deps: NativeKeyBridgeDeps) {
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const pending = new Map<string, Pending>();
  let seq = 0;
  let features: readonly string[] = [];

  const ask = (op: Record<string, unknown>, session: string | undefined, ms: number) =>
    new Promise<Answer>((resolve) => {
      const id = `key-${++seq}`;
      const timer = setT(() => finish(null), ms);
      const finish = (answer: Answer) => {
        if (!pending.delete(id)) return;
        clearT(timer);
        resolve(answer);
      };
      pending.set(id, { session, done: finish });
      deps.send({ ...op, id, ...(session ? { session } : {}) });
    });

  /** The step a non-answer or an answer of the wrong kind ends as. */
  const stop = (a: Answer, partial?: string[]): BridgeStep<never> | null => {
    if (a === null) return { type: 'lost' };
    if (a.event === 'tagLost') return { type: 'lost', ...(partial?.length ? { partial } : {}) };
    if (a.event === 'tagHoldFailed') return { type: 'refused', code: asHold(a.code) };
    return null;
  };

  const make = (transport: 'builtin' | 'usb'): KeyBridge => {
    const end = (session: string) => deps.send({ op: 'tagSessionEnd', session });
    /** One tap on a read session: the tag, or why there is none. */
    const tap = async (prompt: string, signal: AbortSignal) => {
      if (signal.aborted) return { type: 'aborted' } as const;
      const first = ask(
        { op: 'tagSession', prompt, timeoutMs: OPEN_MS, intent: 'read' },
        undefined,
        OPEN_MS + 5_000,
      );
      const id = `key-${seq}`;
      const onAbort = () => {
        deps.send({ op: 'tagCancel', id });
        pending.get(id)?.done({ event: 'cancelled' });
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const a = await first;
      signal.removeEventListener('abort', onAbort);
      if (a?.event === 'cancelled') return { type: 'aborted' } as const;
      if (a === null || a.event === 'timeout') return { type: 'timeout' } as const;
      const parsed = TagProgramEventSchema.safeParse(a);
      if (!parsed.success || parsed.data.event !== 'tagSession')
        return { type: 'timeout' } as const;
      return { type: 'tag', session: parsed.data.session, read: parsed.data.tag } as const;
    };
    const open: KeyBridge['open'] = async ({ signal }) => {
      const r = await tap('Hold the blank tag to the device', signal);
      if (r.type !== 'tag') return r;
      if (!r.read.uid) {
        end(r.session);
        return { type: 'timeout' };
      }
      return { type: 'tag', session: r.session, uid: r.read.uid.toUpperCase() };
    };
    return {
      transport,
      open,
      async hold(session, hold, expiresAt) {
        const a = await ask(
          { op: 'tagSessionHold', hold, expiresAt, intent: 'program' },
          session,
          OP_MS,
        );
        if (a?.event === 'tagSessionHold' && a.session === session)
          return { type: 'ok', value: true };
        return stop(a) ?? { type: 'refused', code: UNKNOWN };
      },
      async apdu(session, apdus) {
        const a = await ask({ op: 'apdu', apdus }, session, OP_MS);
        if (a?.event !== 'apdu' || a.session !== session) return stop(a) ?? refusedUnknown();
        const parsed = TagProgramEventSchema.safeParse(a);
        if (!parsed.success || parsed.data.event !== 'apdu') return refusedUnknown();
        const { responses, refused } = parsed.data;
        if (refused === 'HOLD_EXPIRED') return { type: 'refused', code: 'HOLD_EXPIRED' };
        // The allow-list stopped the frame: the relay failed, the tag did not move.
        if (refused) return { type: 'relay' };
        if (responses.length !== apdus.length)
          return { type: 'lost', ...(responses.length ? { partial: responses } : {}) };
        return { type: 'ok', value: responses };
      },
      async readBack(session) {
        // The shell holds one tag session at a time: the program session ends, the read is a fresh tap.
        end(session);
        const r = await tap('Hold the tag again to check it', new AbortController().signal);
        if (r.type !== 'tag') return { type: 'lost' };
        end(r.session);
        return { type: 'ok', value: r.read };
      },
      end,
    };
  };
  const refusedUnknown = (): BridgeStep<never> => ({ type: 'refused', code: UNKNOWN });

  return {
    /** The page features this bridge needs in `hello`. */
    pageFeatures: KEY_PAGE_FEATURES,
    /** Null unless the shell lists the lift (with the program and hold features) and the transport's source is present. */
    bridge(transport: 'builtin' | 'usb'): KeyBridge | null {
      const has = (f: string) => features.includes(f);
      if (!has(TAG_BLANK_LIFT_FEATURE) || !has(TAG_PROGRAM_FEATURE) || !has(TAG_HOLD_FEATURE))
        return null;
      return deps.transportReady(transport) ? make(transport) : null;
    },
    /** The app's `features` from `ready` or `capabilities`. */
    setFeatures(list: unknown) {
      features = Array.isArray(list) ? list.filter((f) => typeof f === 'string') : [];
    },
    /** Ends every op still waiting, as the app is gone (new `ready`). */
    reset() {
      for (const p of [...pending.values()]) p.done(null);
    },
    /** True when the message answers a keying op. Anything else is left to the other handlers. */
    handle(message: Record<string, unknown>): boolean {
      const id = typeof message.id === 'string' ? message.id : undefined;
      const session = typeof message.session === 'string' ? message.session : undefined;
      if (message.event === 'tagLost' && session) {
        let any = false;
        for (const p of [...pending.values()]) {
          if (p.session !== session) continue;
          p.done(message);
          any = true;
        }
        return any;
      }
      const p = id ? pending.get(id) : undefined;
      if (!p) return false;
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
