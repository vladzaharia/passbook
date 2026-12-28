import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { SharingConditionSchema } from './profile-sharing.ts';
import { SharedPresentationSchema } from './shared-sun-presentation.ts';

const Token = z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/);
const Target = {
  carrierId: IdSchema,
  passId: IdSchema,
  expectedGeneration: z.number().int().nonnegative().safe(),
};
export const BlankStockUidSchema = z.string().regex(/^[0-9a-fA-F]{14}$/);
export const CommissionSchema = z.union([
  z.strictObject({
    tagId: IdSchema,
    lotId: IdSchema,
    condition: z.enum(['verified_stock', 'unknown']),
  }),
  z.strictObject({
    blank: z.strictObject({ uid: BlankStockUidSchema }),
    lotId: IdSchema,
    condition: z.literal('verified_stock'),
  }),
]);
export const CommissionedSchema = z.strictObject({
  carrierId: IdSchema,
  generation: z.number().int().nonnegative(),
  state: z.enum(['commissioned', 'quarantined']),
  hint: z
    .string()
    .regex(/^[0-9A-F]{4}$/)
    .optional(),
});
export const CarrierStockQuerySchema = z.strictObject({ cursor: IdSchema.optional() });
export const CarrierStockSchema = z.strictObject({
  cards: z
    .array(
      z.strictObject({
        carrierId: IdSchema,
        expectedGeneration: Target.expectedGeneration,
        profile: z.enum(['basic', 'sun']),
        hint: z.string().regex(/^[0-9A-F]{4}$/),
        label: z.string().max(40).nullable(),
      }),
    )
    .max(40),
  nextCursor: IdSchema.nullable(),
  beneficiaries: z.array(
    z.strictObject({
      relationshipId: IdSchema,
      slot: z.string().min(1).max(64),
    }),
  ),
  anonymous: z.boolean(),
});
export type CarrierStock = z.infer<typeof CarrierStockSchema>;

export const HandoffSchema = z.strictObject({ ...Target, relationshipId: IdSchema });
export const HandoffResultSchema = z.strictObject({ handoff: Token, expiresAt: TimestampSchema });
export const IssueSchema = z.strictObject({
  ...Target,
  kind: z.enum(['bearer', 'loan']),
  expiresAt: TimestampSchema,
});
export const ClaimCarrierSchema = z.strictObject({
  expectedUserId: IdSchema,
  handoff: Token,
  /** Trusted phone envelope, sealed to the private Test issuer. */
  sharedProof: SharedPresentationSchema.optional(),
});
export const AssignedCarrierSchema = z.strictObject({
  bindingId: IdSchema,
  assignmentId: IdSchema,
  generation: z.number().int().positive(),
});
export type Commission = z.infer<typeof CommissionSchema>;
export type Handoff = z.infer<typeof HandoffSchema>;
export type Issue = z.infer<typeof IssueSchema>;
export type ClaimCarrier = z.infer<typeof ClaimCarrierSchema>;
export type AssignedCarrier = z.infer<typeof AssignedCarrierSchema>;

export const HolderCardSchema = z.strictObject({
  assignmentId: IdSchema,
  bindingId: IdSchema,
  generation: z.number().int().positive().safe(),
  tagId: IdSchema,
  label: z.string().nullable(),
  hint: z.string().regex(/^[0-9A-F]{4}$/),
  profile: z.enum(['basic', 'sun']),
  assignedAt: TimestampSchema,
  preferred: z.boolean(),
});
export const HolderCardsSchema = z.strictObject({
  conditions: z.array(SharingConditionSchema).max(16).optional(),
  ownerGeneration: z.number().int().positive().safe(),
  beneficiary: z.boolean(),
  canClaim: z.boolean(),
  canInvite: z.boolean(),
  preferenceRevision: z.number().int().nonnegative().safe(),
  cards: z.array(HolderCardSchema),
  sharedCard: z
    .strictObject({
      bindingId: IdSchema,
      linkedAt: TimestampSchema,
      usable: z.boolean(),
    })
    .optional(),
});
const Selection = {
  expectedUserId: IdSchema,
  assignmentId: IdSchema,
  bindingId: IdSchema,
  generation: z.number().int().positive().safe(),
  preferenceRevision: z.number().int().nonnegative().safe(),
};
export const CardControlSchema = z.discriminatedUnion('operation', [
  z.strictObject({ ...Selection, operation: z.enum(['primary', 'lost', 'unbind', 'return']) }),
  z.strictObject({ ...Selection, operation: z.literal('replace'), handoff: Token }),
]);
export const SharedCardControlSchema = z.strictObject({
  expectedUserId: IdSchema,
  bindingId: IdSchema,
  operation: z.enum(['shared_lost', 'shared_unlink']),
});
export type SharedCardControl = z.infer<typeof SharedCardControlSchema>;
export const HolderActionSchema = z.discriminatedUnion('operation', [
  ...CardControlSchema.options,
  SharedCardControlSchema,
]);
export type HolderAction = z.infer<typeof HolderActionSchema>;
export type HolderCard = z.infer<typeof HolderCardSchema>;
export type HolderCards = z.infer<typeof HolderCardsSchema>;
export type CardControl = z.infer<typeof CardControlSchema>;

export const BeneficiaryCardPassesSchema = z.array(
  z.strictObject({
    passId: IdSchema,
    name: z.string(),
    organization: z.string(),
  }),
);
export type BeneficiaryCardPasses = z.infer<typeof BeneficiaryCardPassesSchema>;
