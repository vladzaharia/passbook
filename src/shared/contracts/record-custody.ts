import { z } from 'zod';
import { ENTRY_LEN, HEADER_LEN, MAX_ENTRIES } from '../tag-record.ts';
import { IdSchema } from './common.ts';
import { CredentialOfflineScopeSchema, RecordPublicKeySchema } from './credential-offline.ts';

/** Private main Worker → record issuer binding. Only the job authority supplies this pin. */
export const RecordPinSchema = RecordPublicKeySchema.omit({
  purpose: true,
  retireAfter: true,
}).extend({
  scope: CredentialOfflineScopeSchema,
  signerRef: IdSchema,
});
export type RecordPin = z.infer<typeof RecordPinSchema>;

export const ReservedRecordSchema = RecordPinSchema.extend({
  jobId: IdSchema,
  step: z.number().int().min(1).max(65535),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  uid: z.string().regex(/^[0-9a-f]{14}$/),
  body: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.length <= HEADER_LEN + MAX_ENTRIES * ENTRY_LEN),
});
export type ReservedRecord = z.infer<typeof ReservedRecordSchema>;

export interface RecordSigner {
  ready(pin: RecordPin): Promise<boolean>;
  sign(record: ReservedRecord): Promise<Uint8Array>;
}
