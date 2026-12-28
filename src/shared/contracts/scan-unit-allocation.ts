import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';
import { RosterKeySchema } from './tag-records.ts';

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Signature = z.string().regex(/^[0-9a-f]{128}$/);
const generation = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const UnitRequestSchema = z.strictObject({
  ticketId: IdSchema,
  idempotencyKey: UuidV7Schema,
  readerKey: RosterKeySchema.shape.x,
  expiresAt: TimestampSchema,
});
export type UnitRequest = z.infer<typeof UnitRequestSchema>;
export const UnitAuthoritySchema = z.strictObject({
  orgId: IdSchema,
  mode: z.literal('test'),
  scopeId: IdSchema,
  scannerId: IdSchema,
  sessionId: IdSchema,
  staffId: IdSchema,
  staffGeneration: generation,
  scannerGeneration: generation,
  configGeneration: generation,
  sessionGeneration: generation,
  eventGeneration: generation,
  issuerKey: RosterKeySchema.shape.x,
});
export type UnitAuthority = z.infer<typeof UnitAuthoritySchema>;
export const UnitAllocationSchema = UnitAuthoritySchema.extend({
  id: IdSchema,
  generation,
  policyDigest: Digest,
  readerKey: RosterKeySchema.shape.x,
  unitDigest: Digest,
  issuedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  action: z.literal('check_in'),
  quantity: z.literal(1),
  source: z.literal('camera'),
});
export type UnitAllocation = z.infer<typeof UnitAllocationSchema>;
export const SignedUnitSchema = z.strictObject({
  manifest: UnitAllocationSchema,
  signature: Signature,
});
export type SignedUnit = z.infer<typeof SignedUnitSchema>;

export const UnitReceiptSchema = z.strictObject({
  allocationId: IdSchema,
  generation,
  sequence: z.literal(1),
  operationKey: UuidV7Schema,
  at: TimestampSchema,
  unitDigest: Digest,
  signature: Signature,
});
export type UnitReceipt = z.infer<typeof UnitReceiptSchema>;
export const UnitCloseSchema = z
  .strictObject({
    allocationId: IdSchema,
    generation,
    sequence: z.union([z.literal(0), z.literal(1)]),
    frozenAt: TimestampSchema,
    receipt: UnitReceiptSchema.nullable(),
    signature: Signature,
  })
  .refine((x) => x.sequence === Number(!!x.receipt));
export type UnitClose = z.infer<typeof UnitCloseSchema>;
export const UnitCloseResultSchema = z.strictObject({
  id: IdSchema,
  spent: z.boolean(),
  replay: z.boolean(),
});
