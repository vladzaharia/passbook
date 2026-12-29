// Memory budgets use the actual link and measured free space after protected pages and TLVs.
import { TYPE2_CHIPS } from './contracts/reader-allow-write.ts';
import {
  ENTRY_LEN,
  HEADER_LEN,
  MAX_ENTRIES,
  parseTagRecord,
  SIG_LEN,
  TagRecordError,
} from './tag-record.ts';

export type RecordChip = keyof typeof TYPE2_CHIPS | 'ntag424';
export const E105_BYTES = 128;
export const LINK_RECORD_BYTES = 45;

export function uriRecordBytes(uri: string): number {
  const bytes = new TextEncoder().encode(uri).length;
  const short = uri.startsWith('https://') ? bytes - 8 : bytes;
  if (short + 1 > 255) throw new RangeError('a short NDEF record holds at most 255 payload bytes');
  return 5 + short;
}

export function payloadBytes(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > MAX_ENTRIES)
    throw new RangeError('expected one to eight entries');
  return HEADER_LEN + ENTRY_LEN * n + SIG_LEN;
}
export const type2UserBytes = (chip: keyof typeof TYPE2_CHIPS): number =>
  (TYPE2_CHIPS[chip].userLast - 4 + 1) * 4;

export interface RecordLayout {
  chip: RecordChip;
  /** URI record including header. Omit only on dedicated E105. */
  linkBytes?: number;
  /** Measured Type 2 lock and memory TLVs and reserved gaps. */
  preservedBytes?: number;
  /** Bounds from the tag's CC and inspected accessible region. */
  availableBytes?: number;
}

export function recordFits(layout: RecordLayout, n: number): boolean {
  if (!Number.isInteger(n) || n < 1 || n > MAX_ENTRIES) return false;
  const { chip, linkBytes, preservedBytes, availableBytes } = layout;
  if (chip === 'ntag424')
    return (
      linkBytes === undefined &&
      preservedBytes === undefined &&
      (availableBytes === undefined || availableBytes === E105_BYTES) &&
      payloadBytes(n) <= E105_BYTES
    );
  if (
    linkBytes === undefined ||
    !Number.isInteger(linkBytes) ||
    linkBytes < 5 ||
    linkBytes > 259 ||
    preservedBytes === undefined ||
    !Number.isSafeInteger(preservedBytes) ||
    preservedBytes < 0 ||
    availableBytes === undefined ||
    !Number.isSafeInteger(availableBytes) ||
    !Object.hasOwn(TYPE2_CHIPS, chip)
  )
    return false;
  const ndef = linkBytes + 3 + payloadBytes(n);
  const total = preservedBytes + (ndef < 255 ? 2 : 4) + ndef + 1;
  return total <= Math.min(type2UserBytes(chip), availableBytes);
}

export function maxRecordEntries(layout: RecordLayout): number {
  for (let i = MAX_ENTRIES; i > 0; i--) if (recordFits(layout, i)) return i;
  return 0;
}

export function e105File(record: Uint8Array): Uint8Array {
  const parsed = parseTagRecord(record);
  if (!recordFits({ chip: 'ntag424' }, parsed.entries.length))
    throw new TagRecordError('length', 'record exceeds E105');
  const out = new Uint8Array(E105_BYTES);
  out.set(record);
  return out;
}

export function readE105(file: Uint8Array): Uint8Array {
  if (file.length !== E105_BYTES || (file[2] ?? 255) >= MAX_ENTRIES)
    throw new TagRecordError('length', 'wrong E105 span');
  const end = payloadBytes((file[2] ?? 0) + 1);
  if (end > file.length || file.subarray(end).some((b) => b !== 0))
    throw new TagRecordError('length', 'invalid E105 padding');
  const record = Uint8Array.from(file.subarray(0, end));
  parseTagRecord(record);
  return record;
}
