import {
  type ReaderEvent,
  ReaderEventSchema,
  type ReaderState,
} from '../../../shared/contracts/reader-bridge.ts';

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

/** Stand-in state for a reader that left the list. */
export const GONE = (id: string): ReaderState => ({
  id,
  model: 'ccid',
  transport: 'usb',
  state: 'disconnected',
  active: false,
  mode: 'unknown',
  pinned: false,
  pinnedBy: 'device',
  passThrough: false,
});

/** Events this module owns. */
export const READER_EVENTS = new Set([
  'readers',
  'readerFound',
  'readerPaired',
  'readerError',
  'readerModeSet',
  'readerCard',
  'readerCardGone',
  'readerApdu',
]);

/** Events that name an exchange (`session`): only the reader that opened it takes them. */
export const SESSION_EVENTS = new Set(['readerApdu', 'readerCardGone']);
