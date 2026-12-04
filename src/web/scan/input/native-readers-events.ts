import { type ReaderEvent, ReaderEventSchema } from '../../../shared/contracts/reader-bridge.ts';

/** An ATR is at most 33 bytes; the contract's 520-char cap is for APDUs. */
const ATR_HEX_MAX = 66;

/** One app message to a validated reader event, unknown fields dropped; null when it is not one. */
export function parseReaderEvent(message: unknown): ReaderEvent | null {
  const parsed = ReaderEventSchema.safeParse(message);
  if (!parsed.success) return null;
  const e = parsed.data;
  if (e.event === 'readerCard' && e.atr.length > ATR_HEX_MAX) return null;
  return e;
}
