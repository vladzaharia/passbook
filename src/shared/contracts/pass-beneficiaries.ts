import { z } from 'zod';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';
import { SharingConditionSchema } from './profile-sharing.ts';

const Account = { expectedUserId: IdSchema };
const Slot = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const Token = z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/);
const Generation = z.number().int().positive().safe();
export const EnrollTestProfileSchema = z.strictObject({
  ...Account,
  optIn: z.literal(true),
  invitation: Token.optional(),
});
export const BeneficiaryInviteSchema = z.strictObject({
  ...Account,
  mode: ModeSchema,
  ownerGeneration: Generation,
  beneficiarySlot: Slot.refine((slot) => slot !== 'self'),
});
export const BeneficiaryInvitationSchema = z.strictObject({
  invitation: Token,
  expiresAt: TimestampSchema,
});
export const ClaimBeneficiarySchema = z
  .strictObject({
    ...Account,
    mode: ModeSchema,
    ownerGeneration: Generation,
    beneficiarySlot: Slot,
    invitation: Token.optional(),
  })
  .refine((input) => (input.beneficiarySlot === 'self') === (input.invitation === undefined));
export const BeneficiarySchema = z.strictObject({
  relationshipId: IdSchema,
  relationshipGeneration: Generation,
  ownerGeneration: Generation,
  beneficiarySlot: Slot,
  passId: IdSchema,
  mode: ModeSchema,
});
export type BeneficiaryInvite = z.infer<typeof BeneficiaryInviteSchema>;
export type ClaimBeneficiary = z.infer<typeof ClaimBeneficiarySchema>;
export type EnrollTestProfile = z.infer<typeof EnrollTestProfileSchema>;

export const SeatPreviewInputSchema = z.strictObject({ ...Account, invitation: Token });
export const SeatPreviewSchema = z.strictObject({
  conditions: z.array(SharingConditionSchema).max(16).optional(),
  passId: IdSchema,
  ownerGeneration: Generation,
  beneficiarySlot: Slot,
  mode: z.literal('test'),
});
export type SeatPreview = z.infer<typeof SeatPreviewSchema>;
