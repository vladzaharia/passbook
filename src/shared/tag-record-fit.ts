// How many handles a record leaves room for on a chip (design §2.3). Pure arithmetic over the chip table.
import { TYPE2_CHIPS } from './contracts/reader-allow-write.ts';
import { HANDLE_LEN, HEADER_LEN, MAX_HANDLES, SIG_LEN } from './tag-record.ts';

export type RecordChip = keyof typeof TYPE2_CHIPS | 'ntag424';

/** Bytes of NDEF file 02 on an NTAG 424 DNA. */
export const NTAG424_FILE_BYTES = 256;
/** NLEN prefix of a Type 4 NDEF file. */
const NLEN_BYTES = 2;
/** TLV `03 L` plus the terminator `FE` of a Type 2 tag. */
const TYPE2_FRAMING = 3;
/** Header of the short-form record: flags, type length, payload length. */
const RECORD_HEADER = 3;
/** A link `https://passbook.mobile/t/<22>` as a URI record. */
export const LINK_RECORD_BYTES = 45;
/** The SUN link of an NTAG 424 DNA as a URI record: a 424 always carries it. */
export const SUN_LINK_RECORD_BYTES = 99;

/** The NDEF record length of a URI, with the `https://` prefix code (04) used when it applies. */
export function uriRecordBytes(uri: string): number {
  const bytes = new TextEncoder().encode(uri).length;
  const short = uri.startsWith('https://') ? bytes - 'https://'.length : bytes;
  if (short + 1 > 255) throw new RangeError('a short NDEF record holds at most 255 payload bytes');
  // flags, type length, payload length, type 'U', abbreviation code
  return 5 + short;
}

/** Bytes of a record with n handles, with its NDEF record header. */
export const recordBytes = (n: number): number =>
  RECORD_HEADER + HEADER_LEN + HANDLE_LEN * n + SIG_LEN;

/** User memory of a Type 2 chip in bytes, from the chip table (pages 4 to `userLast`). */
export const type2UserBytes = (chip: keyof typeof TYPE2_CHIPS): number =>
  (TYPE2_CHIPS[chip].userLast - 4 + 1) * 4;

/** Bytes left for the record beside a link record of `linkBytes`; may be negative. */
function room(chip: RecordChip, linkBytes: number): number {
  return chip === 'ntag424'
    ? NTAG424_FILE_BYTES - NLEN_BYTES - linkBytes
    : type2UserBytes(chip) - TYPE2_FRAMING - linkBytes;
}

/** Most handles that fit beside the link, 0 when not even one does, never more than 8. */
export function maxRecordHandles(
  chip: RecordChip,
  linkBytes = chip === 'ntag424' ? SUN_LINK_RECORD_BYTES : LINK_RECORD_BYTES,
): number {
  const fit = Math.floor((room(chip, linkBytes) - recordBytes(0)) / HANDLE_LEN);
  return Math.max(0, Math.min(MAX_HANDLES, fit));
}

export function recordFits(
  chip: RecordChip,
  n: number,
  linkBytes = chip === 'ntag424' ? SUN_LINK_RECORD_BYTES : LINK_RECORD_BYTES,
): boolean {
  return Number.isInteger(n) && n >= 1 && n <= maxRecordHandles(chip, linkBytes);
}
