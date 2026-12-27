import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

const Token = z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/);
const Target = {
  carrierId: IdSchema,
  passId: IdSchema,
  expectedGeneration: z.number().int().nonnegative().safe(),
};
export const CommissionSchema = z.strictObject({
  tagId: IdSchema,
  lotId: IdSchema,
  condition: z.enum(['verified_stock', 'unknown']),
});
export const CommissionedSchema = z.strictObject({
  carrierId: IdSchema,
  generation: z.number().int().nonnegative(),
  state: z.enum(['commissioned', 'quarantined']),
});
export const HandoffSchema = z.strictObject({ ...Target, relationshipId: IdSchema });
export const HandoffResultSchema = z.strictObject({ handoff: Token, expiresAt: TimestampSchema });
export const IssueSchema = z.strictObject({
  ...Target,
  kind: z.enum(['bearer', 'loan']),
  expiresAt: TimestampSchema,
});
export const ClaimCarrierSchema = z.strictObject({ expectedUserId: IdSchema, handoff: Token });
export const AssignedCarrierSchema = z.strictObject({
  bindingId: IdSchema,
  assignmentId: IdSchema,
  generation: z.number().int().positive(),
});
export type Commission = z.infer<typeof CommissionSchema>;
export type Handoff = z.infer<typeof HandoffSchema>;
export type Issue = z.infer<typeof IssueSchema>;
export type ClaimCarrier = z.infer<typeof ClaimCarrierSchema>;
