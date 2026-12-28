import { z } from 'zod';
import { TagRecordBytesSchema } from './tag-records.ts';

export const RecordLocationSchema = z.enum(['type2', 'e105']);
export type RecordLocation = z.infer<typeof RecordLocationSchema>;

// No observation means this surface never inspected the slot. Only an explicit
// absent result certifies that the reader completed the relevant read.
export const RecordCaptureSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('present'),
    location: RecordLocationSchema,
    bytes: TagRecordBytesSchema,
  }),
  z.strictObject({
    state: z.enum(['absent', 'unsupported', 'truncated', 'malformed', 'duplicate']),
    location: RecordLocationSchema,
  }),
]);

export type RecordCapture = z.infer<typeof RecordCaptureSchema>;

export const captureFailed = (record?: RecordCapture): boolean =>
  record !== undefined && record.state !== 'absent' && record.state !== 'present';

// An offline record is independent of the URI proof, which may be checked only by the issuer.
export function acceptsCapture(read: {
  incomplete?: boolean | undefined;
  uid?: string | undefined;
  uidRandom?: boolean | undefined;
  tech: string;
  type?: string | undefined;
  chip?: string | undefined;
  source: string;
  record?: RecordCapture | undefined;
  ndef?: { type: string; value: string } | undefined;
}): boolean {
  const r = read.record;
  if (!r) return true;
  if (read.source !== 'native' && read.source !== 'reader') return false;
  if (captureFailed(r)) return read.incomplete === true;
  if (read.incomplete || read.uidRandom || !read.uid || /^08[0-9a-f]{6}$/i.test(read.uid))
    return false;
  if (r.location === 'e105') {
    return (
      read.tech === 'isodep' &&
      read.type === 'type4' &&
      read.chip === 'NTAG 424 DNA' &&
      read.uid.length === 14 &&
      (r.state !== 'present' || r.bytes.length <= 164) &&
      (!read.ndef || read.ndef.type === 'U')
    );
  }
  return (
    read.tech === 'a' &&
    read.type === 'type2' &&
    read.uid.length !== 16 &&
    (r.state !== 'present' ||
      (read.ndef?.type === 'U' &&
        /^https:\/\/passbook\.mobile\/t\/[A-Za-z0-9_-]{22}$/.test(read.ndef.value)))
  );
}
export const TAG_READ_RECORD = 'tagReadRecord';
export const TAG_READ_E105 = 'tagReadE105';
export const canReadRecord = (features: readonly string[], location: 'type2' | 'e105') =>
  features.includes(location === 'type2' ? TAG_READ_RECORD : TAG_READ_E105);
export const RecordReadFeaturesSchema = z
  .array(z.enum([TAG_READ_RECORD, TAG_READ_E105]))
  .max(2)
  .refine((a) => new Set(a).size === a.length);
