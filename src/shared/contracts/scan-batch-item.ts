import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { CredentialOfflineScopeSchema } from './credential-offline.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { ScanDirectionSchema, ScanMethodSchema, UuidV7Schema } from './scan.ts';
import * as seal from './scan-batch-seal.ts';
import { ScanBatchTagSchema, TAG_BATCH_CODE_RE } from './tag-records.ts';

/** One read a device queued offline (`ScanBatchRequestSchema.items`). */
export const ScanBatchItemSchema = z
  .object({
    idempotencyKey: UuidV7Schema,
    code: z.string().min(1).max(1024).optional(),
    sealed: seal.ScanBatchSealSchema.optional(),
    method: ScanMethodSchema,
    clientTs: TimestampSchema,
    direction: ScanDirectionSchema.optional(),
    /** The staff signed in at the door when it read the code. A claim, kept on the record; the server attributes by the live session. */
    staffId: IdSchema.optional(),
    /** An offline heads-up never reached the server, so a queued override carries this, not `overrideOf`. */
    override: z.boolean().optional(),
    /** How the door decided: `listed` on the roster, `unverified` by staff with no list, `refused` turned away. */
    door: z.enum(['listed', 'unverified', 'refused']).optional(),
    /** An offline tag read: sealed evidence and the chosen pass entry. */
    tag: ScanBatchTagSchema.optional(),
    /** "Check in now" from an offline identify: replayed as an act, kept on the record. */
    origin: z.literal('identify').optional(),
  })
  .refine(
    (i) =>
      i.tag === undefined ||
      (i.method === 'nfc' && !i.sealed && !i.override && !i.origin && i.door !== undefined),
    { path: ['tag'], message: 'A tag requires one sealed NFC decision.' },
  )
  .refine(seal.codeXorSealed, seal.CODE_XOR_SEALED)
  .refine((i) => i.tag !== undefined || !isTagReference(i.code), {
    path: ['tag'],
    message: 'A tag reference requires sealed tag evidence.',
  })
  .refine((i) => i.tag === undefined || (i.code !== undefined && TAG_BATCH_CODE_RE.test(i.code)), {
    path: ['code'],
    message: "A tag item's code is t:<recordId> or t:-.",
  });

export function isTagReference(value: string | null | undefined): boolean {
  return value !== undefined && value !== null && /^t:/i.test(value.trim());
}

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Epoch = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** The sealed reader receipt. The importing service binds these fields to the outer item and current actor. */
export const TagEvidenceSchema = z.strictObject({
  scope: CredentialOfflineScopeSchema,
  scannerId: IdSchema,
  generation: Epoch,
  sequence: Epoch.min(1),
  sessionId: IdSchema.nullable(),
  idempotencyKey: UuidV7Schema,
  clientTs: TimestampSchema,
  decision: z.enum(['listed', 'unverified', 'refused']),
  decidedLevel: z.literal('basic'),
  /** The reader relied on an explicitly approved low-risk image without subject pages. */
  rosterless: z.literal(true).optional(),
  /** A refused read does not carry a permit. */
  grant: z
    .strictObject({
      permit: z.string().regex(/^[0-9a-f]{32}$/),
      until: TimestampSchema,
    })
    .optional(),
  policyDigest: Digest,
  recordId: Digest.nullable(),
  entryHash: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .nullable(),
  read: TagReadSchema,
});
export type TagEvidence = z.infer<typeof TagEvidenceSchema>;

export const TagImportReceiptSchema = z.strictObject({
  disposition: z.enum(['verified', 'rejected', 'gap', 'disputed']),
  decidedLevel: z.literal('basic').nullable(),
  sunCheck: z.enum(['missing', 'bad']).nullable(),
  sequence: Epoch.min(1).nullable(),
});
export type TagImportReceipt = z.infer<typeof TagImportReceiptSchema>;
