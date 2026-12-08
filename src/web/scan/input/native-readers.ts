import { readerMayRead } from '../../../shared/contracts/nfc-reader.ts';
import {
  programArmWindowOk,
  READER_SESSION_MS,
  type ReaderErrorCode,
  type ReaderIntent,
  type ReaderState,
  transportAllows,
} from '../../../shared/contracts/reader-bridge.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { GONE, parseReaderEvent, READER_EVENTS, SESSION_EVENTS } from './native-readers-events.ts';
import { type CardSession, type RelayRefusal, toBytes, toHex } from './reader/card-link.ts';
import { ReaderError } from './reader/reader-error.ts';
import type { ReaderSlot } from './reader/reader-source.ts';

/** Per-APDU wait: the Android `IsoDep` value (design 3.2). */
export const READER_APDU_MS = 2_500;

export interface NativeReadersDeps {
  /** Posts one op at the negotiated version. */
  send(op: Record<string, unknown>): void;
  now(): number;
  role(): 'scan' | 'kiosk';
  /** The device's `nfcReader.use` setting. */
  use(): boolean;
  /** The reader source (`createReaderSource`): each native reader is attached to it as a slot and read there with `readTag`. */
  attach(slot: ReaderSlot): () => void;
  /** A card that reads can not be given to a write or program flow: it gets the session instead. */
  armedCard?(reader: string, intent: 'write' | 'program', card: CardSession): void;
  onReaders?(readers: ReaderState[]): void;
  /** Every attached reader hears every reader error: filter by your own op id. */
  onError?(e: { id?: string; reader?: string; code: ReaderErrorCode }): void;
  onFound?(e: { id: string; handle: string; name: string }): void;
  onPaired?(e: { id: string; reader: ReaderState }): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

interface Open {
  reader: string;
  epoch: number;
  gone: boolean;
  finished: boolean;
  guard?: unknown;
  pending: Map<string, { resolve(v: PendingResult): void; timer: unknown }>;
}
type PendingResult = { responses: Uint8Array[]; refused?: RelayRefusal } | { lost: true };
interface Armed {
  reader: string;
  intent: 'write' | 'program';
  timer: unknown;
}

/**
 * The page side of the `nfcReaders` bridge feature (design 8): reader slots over `readerApdu`. Every ready,
 * permitted reader reads through `readTag`; `write` and `program` arm only from a server-started hold.
 * Feed it app messages with `handle`; it never calls the network.
 */
export function createNativeReaders(deps: NativeReadersDeps) {
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let on = false;
  /** Bumped by every `hello`: work begun under an older one is dropped (design 4.6). */
  let epoch = 0;
  let readers: ReaderState[] = [];
  const sessions = new Map<string, Open>();
  interface SlotEntry {
    cards: Set<(c: CardSession) => void>;
    states: Set<(s: ReaderState) => void>;
    detach: () => void;
  }
  const slots = new Map<string, SlotEntry>();
  let armed: Armed | null = null;
  let seq = 0;

  const mayRead = (r: ReaderState) =>
    r.mode === 'app' &&
    (r.state === 'ready' || r.state === 'card') &&
    readerMayRead({ role: deps.role(), settings: { use: deps.use() }, reader: r });
  const find = (id: string) => readers.find((r) => r.id === id);

  const endSession = (session: string, o: Open, power: boolean) => {
    if (o.finished) return;
    o.finished = true;
    clearT(o.guard);
    for (const p of o.pending.values()) {
      clearT(p.timer);
      p.resolve({ lost: true });
    }
    o.pending.clear();
    sessions.delete(session);
    if (power && o.epoch === epoch && on) deps.send({ op: 'readerCardDone', session });
  };

  const link = (session: string, o: Open, atr: Uint8Array, passThrough: boolean): CardSession => ({
    atr,
    passThrough,
    async exchange(apdus) {
      if (o.finished || o.gone || o.epoch !== epoch) throw new ReaderError('CARD_LOST');
      const id = `q${++seq}`;
      const result = await new Promise<PendingResult>((resolve) => {
        const timer = setT(() => {
          o.pending.delete(id);
          resolve({ lost: true });
        }, READER_APDU_MS);
        o.pending.set(id, { resolve, timer });
        deps.send({ op: 'readerApdu', id, session, apdus: apdus.map(toHex) });
      });
      if ('lost' in result) throw new ReaderError('CARD_LOST');
      return result;
    },
    done: () => endSession(session, o, true),
  });

  const disarm = (power = true) => {
    if (!armed) return;
    clearT(armed.timer);
    const reader = armed.reader;
    armed = null;
    if (power && on) deps.send({ op: 'readerArm', reader, intent: 'read' });
  };

  const addSlot = (id: string) => {
    const cards = new Set<(c: CardSession) => void>();
    const states = new Set<(s: ReaderState) => void>();
    const slot: ReaderSlot = {
      id,
      state: () => find(id) ?? GONE(id),
      onCard: (cb) => {
        cards.add(cb);
        return () => cards.delete(cb);
      },
      onState: (cb) => {
        states.add(cb);
        return () => states.delete(cb);
      },
      arm: (intent) => {
        if (intent === 'read' && armed?.reader === id) disarm();
      },
    };
    slots.set(id, { cards, states, detach: deps.attach(slot) });
  };
  const removeSlot = (id: string) => {
    const e = slots.get(id);
    if (!e) return;
    for (const cb of e.states) cb({ ...GONE(id), state: 'disconnected' });
    e.detach();
    slots.delete(id);
  };

  const dropSessions = (id: string) => {
    for (const [s, o] of sessions) if (o.reader === id) endSession(s, o, false);
  };
  const dropReader = (id: string) => {
    dropSessions(id);
    // The app keeps the arm open for minutes, which holds Android's built-in NFC off.
    if (armed?.reader === id) disarm();
  };

  const arm = (
    intent: 'write' | 'program',
    reader: string,
    hold: string,
    expiresAt: number,
    lock?: boolean,
  ) => {
    const r = find(reader);
    if (!on || !r || !mayRead(r) || !hold) return false;
    if (!programArmWindowOk(expiresAt, deps.now())) return false;
    if (!transportAllows(intent, r.transport)) return false;
    if (armed && armed.reader !== reader) disarm();
    else if (armed) clearT(armed.timer);
    armed = {
      reader,
      intent,
      timer: setT(() => disarm(), Math.max(0, expiresAt - deps.now())),
    };
    deps.send({
      op: 'readerArm',
      reader,
      intent,
      hold,
      expiresAt,
      ...(intent === 'write' && lock ? { lock: true } : {}),
    });
    return true;
  };

  const onCard = (e: { reader: string; session: string; atr: string }) => {
    const r = find(e.reader);
    const open = [...sessions.values()].some((o) => o.reader === e.reader);
    const refuse = () => {
      if (!sessions.has(e.session)) deps.send({ op: 'readerCardDone', session: e.session });
    };
    if (!r || !mayRead(r) || open || sessions.has(e.session) || e.atr.length > 66) {
      refuse();
      return;
    }
    const o: Open = { reader: e.reader, epoch, gone: false, finished: false, pending: new Map() };
    sessions.set(e.session, o);
    o.guard = setT(() => endSession(e.session, o, true), READER_SESSION_MS);
    const card = link(e.session, o, toBytes(e.atr), r.passThrough);
    if (armed?.reader === e.reader && deps.armedCard) {
      // The write or program flow owns the card; it ends the session with `done`.
      const intent = armed.intent;
      deps.armedCard(e.reader, intent, card);
      return;
    }
    const slot = slots.get(e.reader);
    if (!slot || slot.cards.size === 0) {
      card.done();
      return;
    }
    for (const cb of slot.cards) cb(card);
  };

  return {
    /** The app listed `nfcReaders`. Without it nothing here sends or consumes a message. */
    setFeatures(features: unknown) {
      on = Array.isArray(features) && features.includes('nfcReaders');
      if (!on) this.reset();
    },
    /** A new `hello`: older work is stale; the app resets arming itself. */
    reset() {
      epoch++;
      for (const [s, o] of sessions) endSession(s, o, false);
      if (armed) clearT(armed.timer);
      armed = null;
      for (const id of [...slots.keys()]) removeSlot(id);
      readers = [];
    },
    /** Ends every session and puts the armed reader back to `read`: `stop`, pause, a route change. */
    stop() {
      for (const [s, o] of sessions) endSession(s, o, true);
      disarm();
    },
    /** Consumes a reader event. False when the message is not a reader event or the feature is off. */
    handle(message: Record<string, unknown>): boolean {
      const name = message.event;
      if (typeof name !== 'string' || !READER_EVENTS.has(name)) return false;
      if (!on) return true;
      const e = parseReaderEvent(message);
      if (!e) {
        logNativeCode('reader.event_invalid');
        return true;
      }
      if (SESSION_EVENTS.has(name) && !sessions.has(String(message.session))) return false;
      switch (e.event) {
        case 'readers': {
          const before = readers;
          readers = e.readers;
          for (const g of before)
            if (!find(g.id)) {
              dropReader(g.id);
              removeSlot(g.id);
            }
          for (const r of readers) {
            if (!mayRead(r)) {
              dropSessions(r.id);
              if (armed?.reader === r.id) disarm(true);
            }
            if (!slots.has(r.id)) addSlot(r.id);
            for (const cb of slots.get(r.id)?.states ?? []) cb(r);
          }
          deps.onReaders?.(readers);
          break;
        }
        case 'readerCard':
          onCard(e);
          break;
        case 'readerCardGone': {
          const o = sessions.get(e.session);
          if (!o || o.reader !== e.reader) break;
          o.gone = true;
          for (const p of o.pending.values()) {
            clearT(p.timer);
            p.resolve({ lost: true });
          }
          o.pending.clear();
          if (armed?.reader !== e.reader) endSession(e.session, o, false);
          break;
        }
        case 'readerApdu': {
          const o = sessions.get(e.session);
          const p = o?.pending.get(e.id);
          if (!o || !p || o.epoch !== epoch) break;
          o.pending.delete(e.id);
          clearT(p.timer);
          if (e.code) p.resolve({ lost: true });
          else
            p.resolve({
              responses: e.responses.map(toBytes),
              ...(e.refused ? { refused: e.refused } : {}),
            });
          break;
        }
        case 'readerError':
          if (e.reader && armed?.reader === e.reader) disarm();
          deps.onError?.({ id: e.id, reader: e.reader, code: e.code });
          break;
        case 'readerFound':
          deps.onFound?.(e);
          break;
        case 'readerPaired':
          deps.onPaired?.(e);
          break;
        default:
          break;
      }
      return true;
    },
    /** Arm `write` from a server-started tag write (`POST /scan/tags/writes`): never page-invented. */
    armWrite: (reader: string, hold: string, expiresAt: number, lock?: boolean) =>
      arm('write', reader, hold, expiresAt, lock),
    /** Arm `program` from a server-issued program hold. */
    armProgram: (reader: string, hold: string, expiresAt: number) =>
      arm('program', reader, hold, expiresAt),
    /** The flow ended: back to `read`. */
    disarm: () => disarm(),
    armed: (): { reader: string; intent: ReaderIntent } | null =>
      armed ? { reader: armed.reader, intent: armed.intent } : null,
    readers: () => readers,
    /** A reader is ready and allowed to read: `tagReaderOf`'s `externalReady`. */
    externalReady: () => on && readers.some(mayRead),
    epoch: () => epoch,
  };
}
