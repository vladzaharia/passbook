import { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf } from './common.ts';
import { ActiveDelegationSchema } from './person-delegations.ts';
import { ProfileDecisionNoticeSchema } from './profile-decision.ts';
import { ProfileSharingPolicySchema } from './profile-sharing.ts';

export const ProfileSharingQuerySchema = PageQuerySchema.extend({ passId: IdSchema.optional() });
export const ProfileSharingItemSchema = z.strictObject({
  requestId: IdSchema,
  delegation: z.enum(['list', 'preview']).optional(),
  passId: IdSchema,
  templateName: z.string(),
  state: z.enum(['upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired']),
  required: z.boolean(),
  askAt: z.enum(['when_added', 'first_scan']),
  policy: ProfileSharingPolicySchema,
});
export const ProfileSharingReviewSchema = z.union([
  ProfileDecisionNoticeSchema.extend({ delegations: z.array(ActiveDelegationSchema).optional() }),
  ProfileSharingItemSchema.extend({
    delegation: z.literal('preview'),
    decision: z
      .strictObject({
        revision: z.number().int().positive(),
        noticeDigest: z.string().min(1).max(128),
        actions: z
          .array(
            z.strictObject({ operation: z.enum(['accept', 'decline']), delegationId: IdSchema }),
          )
          .min(1)
          .max(2),
      })
      .optional(),
  }),
]);
export const ProfileSharingListSchema = pageOf(ProfileSharingItemSchema);
export type ProfileSharingItem = z.infer<typeof ProfileSharingItemSchema>;
