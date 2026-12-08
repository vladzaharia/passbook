import { TagUidSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import { type ReaderEvent, ReaderEventSchema } from '../../../shared/contracts/reader-bridge.ts';
import type { CardSession } from '../input/reader/card-link.ts';
import { toBytes, toHex } from '../input/reader/card-link.ts';
import { isCompleteRead, readTag } from '../input/reader/read-tag.ts';
import { ReaderError } from '../input/reader/reader-error.ts';
import type { BridgeStep, KeyBridge } from '../tag-job/perform-key.ts';
import { asHold, refusedUnknown, relayStep } from './native-key-steps.ts';

const CARD_MS = 30_000;
const OP_MS = 15_000;
/** `FF CA`: the card's UID, on the `read` allow-list. */
const GET_UID = 'FFCA000000';

type Answer = ReaderEvent | null;
interface Waiter {
  /** An event that ends the wait, or undefined to keep waiting. */
  take(e: ReaderEvent): boolean;
  done(a: Answer): void;
}

export interface ReaderKeyBridgeDeps {
  send(op: Record<string, unknown>): void;
  /** The USB reader that keys now, if any. */
  reader(): string | null;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Blank keying over a USB reader, on the reader-bridge ops (`reader-bridge.ts`): the card arrives as a `read`
 * session, `readerArm{program, hold, session}` upgrades it in place (and again to refetch the bind), each
 * `readerApdu` has one reply, and the read-back is a fresh card under the default `read` arm. Events it waits
 * for are consumed by `handle`, before the reader slots see them. Nothing from a frame or answer is logged.
 */
export function createReaderKeyBridge(deps: ReaderKeyBridgeDeps) {
  let waiter: Waiter | null = null;
  let seq = 0;
  let resets = 0;
  const ended = new Set<string>();
  let activeReader: string | null = null;

  const wait = (ms: number, take: Waiter['take']) =>
    new Promise<Answer>((resolve) => {
      const timer = deps.setTimeout(() => finish(null), ms);
      const finish = (a: Answer) => {
        if (waiter !== w) return;
        waiter = null;
        deps.clearTimeout(timer);
        resolve(a);
      };
      const w: Waiter = { take, done: finish };
      // A second wait fails the first closed rather than orphaning it.
      waiter?.done(null);
      waiter = w;
    });

  const end = (session: string) => {
    if (ended.has(session)) return;
    ended.add(session);
    deps.send({ op: 'readerCardDone', session });
  };
  /** Before a card there is only the program arm to drop. */
  const disarm = (reader: string) => deps.send({ op: 'readerArm', reader, intent: 'read' });

  const lostCode = (code: string | undefined) =>
    code === 'CARD_LOST' || code === 'READER_DISCONNECTED';

  /** One reader error as a step: the card or reader went, the allow-list stopped a frame, or anything else is a refusal. */
  const errorStep = (code: string): BridgeStep<never> =>
    lostCode(code)
      ? { type: 'lost' }
      : code === 'APDU_REFUSED'
        ? { type: 'relay' }
        : refusedUnknown();

  /** Waits for the next card on the reader. */
  const nextCard = async (reader: string, signal: AbortSignal) => {
    if (signal.aborted) return { type: 'aborted' } as const;
    const w = wait(CARD_MS, (e) => (e.event === 'readerCard' && e.reader === reader) || isError(e));
    const onAbort = () => {
      disarm(reader);
      waiter?.done(null);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const before = resets;
    const a = await w;
    signal.removeEventListener('abort', onAbort);
    // Ended by `reset`, not by the card timer: no card was seen.
    if (signal.aborted || (a === null && resets !== before)) {
      if (a?.event === 'readerCard') end(a.session);
      return { type: 'aborted' } as const;
    }
    if (a?.event !== 'readerCard') return { type: 'timeout' } as const;
    return { type: 'card', session: a.session, atr: a.atr } as const;
  };
  /** An error for this reader, or for one of the key bridge's own ops; another op's error is not ours. */
  const isError = (e: ReaderEvent) =>
    e.event === 'readerError' &&
    (e.id === undefined ? e.reader === activeReader : e.id.startsWith('ukey-'));

  /** One `readerApdu` and its one reply. */
  const exchange = async (session: string, apdus: string[]): Promise<BridgeStep<string[]>> => {
    const id = `ukey-${++seq}`;
    const w = wait(
      OP_MS,
      (e) =>
        (e.event === 'readerApdu' && e.id === id && e.session === session) ||
        (e.event === 'readerCardGone' && e.session === session) ||
        isError(e),
    );
    deps.send({ op: 'readerApdu', id, session, apdus });
    const a = await w;
    if (a === null || a.event === 'readerCardGone') return { type: 'lost' };
    if (a.event === 'readerError') return errorStep(a.code);
    if (a.event !== 'readerApdu') return refusedUnknown();
    return relayStep(a.responses, apdus.length, a.refused, a.code);
  };

  const cardOver = (session: string): CardSession => ({
    atr: new Uint8Array(),
    async exchange(apdus) {
      const r = await exchange(session, apdus.map(toHex));
      if (r.type === 'ok') return { responses: r.value.map(toBytes) };
      if (r.type === 'relay')
        return { responses: (r.partial ?? []).map(toBytes), refused: 'APDU_REFUSED' };
      throw new ReaderError('CARD_LOST');
    },
    done: () => end(session),
  });

  const bridge = (): KeyBridge | null => {
    const reader = deps.reader();
    if (!reader) return null;
    activeReader = reader;
    return {
      transport: 'usb',
      async open({ signal }) {
        const card = await nextCard(reader, signal);
        if (card.type !== 'card') return card;
        const r = await exchange(card.session, [GET_UID]);
        const body = r.type === 'ok' ? (r.value[0] ?? '').toUpperCase() : '';
        const uid = body.endsWith('9000') || body.endsWith('9100') ? body.slice(0, -4) : '';
        if (!TagUidSchema.safeParse(uid).success) {
          end(card.session);
          return { type: 'timeout' };
        }
        return { type: 'tag', session: card.session, uid };
      },
      async hold(session, hold, expiresAt) {
        // The same op for the first hold and the bind refetch: the shell verifies it in place, on the live card.
        const w = wait(
          OP_MS,
          (e) =>
            ((e.event === 'readerHold' || e.event === 'readerHoldFailed') &&
              e.reader === reader &&
              e.session === session) ||
            (e.event === 'readerCardGone' && e.session === session) ||
            isError(e),
        );
        deps.send({ op: 'readerArm', reader, intent: 'program', hold, expiresAt, session });
        const a = await w;
        if (a === null || a.event === 'readerCardGone') return { type: 'lost' };
        if (a.event === 'readerHold' && a.intent === 'program') return { type: 'ok', value: true };
        if (a.event === 'readerHoldFailed') return { type: 'refused', code: asHold(a.code) };
        if (a.event === 'readerError') return errorStep(a.code);
        return refusedUnknown();
      },
      apdu: (session, apdus) => exchange(session, apdus),
      async readBack(session, signal) {
        end(session);
        const card = await nextCard(reader, signal);
        if (card.type !== 'card') return { type: 'lost' };
        try {
          const link = { ...cardOver(card.session), atr: toBytes(card.atr) };
          const tag = await readTag(link);
          if (!isCompleteRead(tag) || tag.ndef?.type !== 'U') return { type: 'lost' };
          return { type: 'ok', value: tag };
        } catch {
          end(card.session);
          return { type: 'lost' };
        }
      },
      end,
    };
  };

  return {
    bridge,
    /** True when the event ends the op being waited for. Anything else is left to the reader slots. */
    handle(message: Record<string, unknown>): boolean {
      if (!waiter) return false;
      const parsed = ReaderEventSchema.safeParse(message);
      if (!parsed.success) return false;
      if (!waiter.take(parsed.data)) return false;
      waiter.done(parsed.data);
      return true;
    },
    /** The app is gone (new `ready`): every wait ends without an answer. */
    reset() {
      resets++;
      waiter?.done(null);
      ended.clear();
    },
  };
}
