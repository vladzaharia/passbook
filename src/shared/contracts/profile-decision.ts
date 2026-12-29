import { z } from 'zod';
import { IdSchema } from './common.ts';
import { ProfileSharingPolicySchema } from './profile-sharing.ts';

export const ProfileDecisionInputSchema = z.strictObject({
  operation: z.enum(['accept', 'decline', 'withdraw']),
  delegationId: IdSchema.optional(),
  expectedRevision: z.number().int().positive(),
  noticeDigest: z.string().min(1).max(128),
});
export type ProfileDecisionInput = z.infer<typeof ProfileDecisionInputSchema>;

export const UpdateSampleSchema = z.strictObject({
  expectedUserId: IdSchema,
  expectedRevision: z.number().int().positive().safe(),
  sampleRevision: z.number().int().nonnegative().safe(),
});
export type UpdateSample = z.infer<typeof UpdateSampleSchema>;

export const ProfileDecisionNoticeSchema = z.strictObject({
  requestId: IdSchema,
  state: z.enum(['upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired']),
  revision: z.number().int().positive(),
  required: z.boolean(),
  deskRequired: z.boolean(),
  resetPending: z.boolean().optional(),
  sample: z
    .strictObject({
      revision: z.number().int().nonnegative().safe(),
      projection: z.enum(['inactive', 'pending', 'current', 'closed']),
    })
    .optional(),
  askAt: z.enum(['when_added', 'first_scan']),
  policy: ProfileSharingPolicySchema,
  noticeDigest: z.string(),
  fields: z.array(
    z.strictObject({
      output: z.string(),
      available: z.boolean(),
      assurance: z.enum(['self', 'endpoint', 'verified']).nullable(),
    }),
  ),
});
export const ProfileDecisionReceiptSchema = z.strictObject({
  decisionId: IdSchema,
  requestId: IdSchema,
  state: z.enum(['approved', 'declined', 'withdrawn']),
  revision: z.number().int().positive(),
});
