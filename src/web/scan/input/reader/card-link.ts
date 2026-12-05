import { ReaderError } from './reader-error.ts';

/** `RelayRefusalSchema` in `nfc-tag-writes.ts`; `send` reports either as `APDU_REFUSED`. */
export type RelayRefusal = 'APDU_REFUSED' | 'HOLD_EXPIRED';

/**
 * One card on one reader (design 3.1). `exchange` runs the APDUs in order and stops at the first status word
 * outside 9000/9100. The optional fields are what a reader slot knows beyond the ATR.
 */
export interface CardSession {
  readonly atr: Uint8Array;
  exchange(apdus: Uint8Array[]): Promise<{ responses: Uint8Array[]; refused?: RelayRefusal }>;
  done(): void;
  /** Firmware allows `FF 00 00 00` pass-through (design 3.2). Default true. */
  readonly passThrough?: boolean;
  /** Byte order of the UID that `FF CA` answers for ISO 15693. ACR readers answer `lsb`, the default. */
  readonly uidOrder?: 'msb' | 'lsb';
}

export interface Reply {
  data: Uint8Array;
  sw: number;
}

export const toBytes = (hex: string): Uint8Array =>
  Uint8Array.from((hex.match(/../g) ?? []).map((b) => Number.parseInt(b, 16)));

export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

/** Sends one command. A refusal is `APDU_REFUSED`; a card that left, or a short answer, is `CARD_LOST`. */
export async function send(card: CardSession, hex: string): Promise<Reply> {
  let result: Awaited<ReturnType<CardSession['exchange']>>;
  try {
    result = await card.exchange([toBytes(hex)]);
  } catch {
    throw new ReaderError('CARD_LOST');
  }
  if (result.refused) throw new ReaderError('APDU_REFUSED');
  const resp = result.responses[0];
  if (!resp || resp.length < 2) throw new ReaderError('CARD_LOST');
  return {
    data: resp.subarray(0, resp.length - 2),
    sw: ((resp[resp.length - 2] ?? 0) << 8) | (resp[resp.length - 1] ?? 0),
  };
}

export const ok = (r: Reply): boolean => r.sw === 0x9000 || r.sw === 0x9100;
