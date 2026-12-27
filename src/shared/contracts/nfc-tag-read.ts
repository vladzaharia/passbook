import { z } from 'zod';
import { acceptsCapture, RecordCaptureSchema } from './tag-record-capture.ts';

/** One tag read from a reader. Split from `nfc-tags.ts` (which re-exports it) to keep files small. */

const NDEF_MAX_BYTES = 1024;
const utf8Bytes = (value: string): number => new TextEncoder().encode(value).length;

/**
 * A UID is 4, 7, 8 or 10 bytes, as hex. 8 bytes is an ISO 15693 UID or a FeliCa IDm. An ISO 15693 UID
 * (`tech` `v`) is MSB-first, so it starts with `E0`. Android `getId` and ACR `FF CA` answer LSB-first: shells
 * and readers convert with `canonicalTagUid(uid, tech, order)` before sending, and the contract refuses an
 * ID that does not start with `E0`, so one tag never gives two refs.
 */
export const TagUidSchema = z
  .string()
  .regex(
    /^(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{14}|[0-9a-fA-F]{16}|[0-9a-fA-F]{20})$/,
    'A tag ID has 4, 7, 8 or 10 bytes.',
  );
/** `a`, `b`: ISO 14443; `isodep`: ISO-DEP over either; `v`: ISO 15693; `f`: FeliCa. */
export const TagTechSchema = z.enum(['a', 'b', 'isodep', 'v', 'f', 'unknown']);
/** NFC Forum tag type of the read, as the reader could tell; `classic` is MIFARE Classic. */
export const TagTypeSchema = z.enum(['type2', 'type3', 'type4', 'type5', 'classic', 'unknown']);
/**
 * Where a read came from: untrusted and informational; the SUN check ignores it. `reader` is an external
 * reader's full read; `keyboard` is a UID typed by a keyboard-mode reader, so it never carries `ndef`.
 */
export const TagSourceSchema = z.enum(['native', 'webnfc', 'reader', 'keyboard']);

/**
 * One tag read from a reader. `uid` or `ndef` is required; the server never trusts `uidRandom` alone.
 * `type`, `chip` (product name, printable ASCII), `ndefWritable`, `capacity` and `locked` (write-protected)
 * are what the reader could tell; a field is absent when the evidence was not read, never guessed.
 * `capacity` is the bytes a single NDEF message may take: for Type 2 the data area minus the NDEF TLV
 * overhead, for Type 4 the maximum NDEF file size minus the 2-byte NLEN. They are informational: the
 * write service decides the tier from them plus the org policy.
 * `incomplete`: the read stopped before the tag's contents were established; never link, write or treat as empty.
 */
export const TagReadSchema = z
  .strictObject({
    uid: TagUidSchema.optional(),
    uidRandom: z.boolean().optional(),
    tech: TagTechSchema,
    type: TagTypeSchema.optional(),
    chip: z
      .string()
      .max(40)
      .regex(/^[\x20-\x7E]*$/)
      .optional(),
    ndefWritable: z.boolean().optional(),
    capacity: z.number().int().min(0).max(65_535).optional(),
    locked: z.boolean().optional(),
    ndef: z
      .strictObject({
        type: z.enum(['U', 'T']),
        value: z
          .string()
          .min(1)
          .refine((v) => utf8Bytes(v) <= NDEF_MAX_BYTES, 'The NDEF record is over 1024 bytes.'),
      })
      .optional(),
    incomplete: z.boolean().optional(),
    /** Separate from the UID and URI. A read reports evidence, never a verification verdict. */
    record: RecordCaptureSchema.optional(),
    source: TagSourceSchema,
  })
  .refine(acceptsCapture, 'The signed record does not match the reader or tag.')
  .refine((read) => read.uid !== undefined || read.ndef !== undefined, 'The read has no tag data.')
  .refine(
    (read) => read.source !== 'keyboard' || (read.ndef === undefined && read.record === undefined),
    'A typed UID has no NDEF.',
  )
  .refine(
    (read) => read.tech !== 'v' || read.uid === undefined || /^E0/i.test(read.uid),
    'An ISO 15693 ID starts with E0.',
  );
export type TagRead = z.infer<typeof TagReadSchema>;

/**
 * An ISO 15693 UID in the contract's order (MSB-first, `E0...`), upper case; other techs are only upper-cased.
 * The source states the byte order it has, because `E0` at both ends makes the order impossible to guess.
 * Android `Tag.getId()` for NfcV and the ACR `FF CA` answer for 15693 are `lsb`. iOS `NFCISO15693Tag.identifier`
 * is to be confirmed on a device by package I3 and is not trusted until then. `TagRead` over the bridge always
 * carries `msb`: shells convert before sending.
 */
export function canonicalTagUid(uid: string, tech: string, order: 'msb' | 'lsb'): string {
  const u = uid.toUpperCase();
  if (tech !== 'v' || order === 'msb') return u;
  return (u.match(/../g) ?? []).reverse().join('');
}

export const TagAssuranceSchema = z.enum(['basic', 'secure']);
/** A tag's tier in UI, API and audit: the assurance names. Basic can be cloned; Secure proves a fresh SUN. */
export const TagTierSchema = TagAssuranceSchema;
export type TagTier = z.infer<typeof TagTierSchema>;
