import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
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
  .refine((i) => i.tag === undefined || (i.code !== undefined && TAG_BATCH_CODE_RE.test(i.code)), {
    path: ['code'],
    message: "A tag item's code is t:<recordId> or t:-.",
  });
