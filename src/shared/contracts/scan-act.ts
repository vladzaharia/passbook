import { z } from 'zod';
import { IdSchema, JsonSchema, TimestampSchema } from './common.ts';
import { TagReadSchema } from './nfc-tags.ts';
import { ScanMethodSchema } from './scan.ts';
import {
  actOriginNamesPass,
  ScanActionApprovalSchema,
  ScanActOriginSchema,
  ScanAdminScopeSchema,
  ScanDirectionSchema,
  UuidV7Schema,
} from './scan-base.ts';
import { chooseFollowComplete, ScanChooseFollowShape } from './tag-records.ts';

/** What a scanner sends to resolve and act on a read. */
export const ScanInputSchema = z.union([
  z.strictObject({ code: z.string().min(1).max(1024), method: ScanMethodSchema }),
  z.strictObject({ passId: IdSchema, method: z.literal('manual') }),
  /** `passId` pins the pass a resolve showed; act only. */
  z
    .strictObject({
      tag: TagReadSchema,
      method: z.literal('nfc'),
      passId: IdSchema.optional(),
      /** An opaque ticket choice from this exact tap. */
      ticketProof: z.string().min(1).max(2048).optional(),
      /** The follow-up to a `choose` outcome: the first scan's id and the candidate index. */
      ...ScanChooseFollowShape,
    })
    .refine(chooseFollowComplete, 'Send chooseOf and choice together, without passId.')
    .refine(
      (i) => !i.ticketProof || (!i.passId && !i.chooseOf),
      'Send a ticket choice with its tap alone.',
    ),
]);
export type ScanInput = z.infer<typeof ScanInputSchema>;
/** What the code and pass-id paths take: a tag read arrives as its pass by NFC (worker only). */
export type ScanCodeInput =
  | Exclude<ScanInput, { tag: unknown }>
  | { passId: string; method: 'nfc' };

const request = {
  idempotencyKey: UuidV7Schema,
  input: ScanInputSchema,
  clientTs: TimestampSchema,
  dayStart: TimestampSchema.optional(),
  scope: ScanAdminScopeSchema.optional(),
};
export const ScanResolveRequestSchema = z.strictObject(request);
export type ScanResolveRequest = z.infer<typeof ScanResolveRequestSchema>;
export const ScanActRequestBaseSchema = z.strictObject({
  ...request,
  continuation: IdSchema.optional(),
  actionId: z.union([z.string().min(1).max(32), z.literal('auto')]),
  amount: z.number().finite().optional(),
  value: JsonSchema.optional(),
  direction: ScanDirectionSchema.optional(),
  /** The heads-up scan being overridden. */
  overrideOf: IdSchema.optional(),
  /** Stop flags acknowledged. */
  confirmed: z.boolean().optional(),
  /** For `set`: the card's version. */
  expectedVersion: z.number().int().optional(),
  group: z.literal('bundle').optional(),
  approval: ScanActionApprovalSchema.optional(),
  /** A "Check in now" from an identify record: `input` must be the identified `passId`. */
  origin: ScanActOriginSchema.optional(),
});
export const ScanActRequestSchema = ScanActRequestBaseSchema.refine(
  actOriginNamesPass,
  'origin needs input.passId',
);
export type ScanActRequest = z.infer<typeof ScanActRequestSchema>;
