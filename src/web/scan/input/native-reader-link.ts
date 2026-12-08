import type { CardSession, RelayRefusal } from './reader/card-link.ts';
import { toHex } from './reader/card-link.ts';
import { ReaderError } from './reader/reader-error.ts';

/** Per-APDU wait: the Android `IsoDep` value (design 3.2). */
export const READER_APDU_MS = 2_500;

export interface Open {
  reader: string;
  epoch: number;
  gone: boolean;
  finished: boolean;
  guard?: unknown;
  pending: Map<string, { resolve(v: PendingResult): void; timer: unknown }>;
}
export type PendingResult = { responses: Uint8Array[]; refused?: RelayRefusal } | { lost: true };
export interface Armed {
  reader: string;
  intent: 'write' | 'program';
  timer: unknown;
}

/** One card's link: `exchange` relays APDUs through the app and times each out; `done` ends the session. */
export function cardLink(
  env: {
    send(op: Record<string, unknown>): void;
    setT(fn: () => void, ms: number): unknown;
    epoch(): number;
    id(): string;
    end(session: string, o: Open, power: boolean): void;
  },
  session: string,
  o: Open,
  atr: Uint8Array,
  passThrough: boolean,
): CardSession {
  return {
    atr,
    passThrough,
    async exchange(apdus) {
      if (o.finished || o.gone || o.epoch !== env.epoch()) throw new ReaderError('CARD_LOST');
      const id = env.id();
      const result = await new Promise<PendingResult>((resolve) => {
        const timer = env.setT(() => {
          o.pending.delete(id);
          resolve({ lost: true });
        }, READER_APDU_MS);
        o.pending.set(id, { resolve, timer });
        env.send({ op: 'readerApdu', id, session, apdus: apdus.map(toHex) });
      });
      if ('lost' in result) throw new ReaderError('CARD_LOST');
      return result;
    },
    done: () => env.end(session, o, true),
  };
}
