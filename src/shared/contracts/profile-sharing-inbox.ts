import { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf } from './common.ts';
import { ProfileSharingPolicySchema } from './profile-sharing.ts';

export const ProfileSharingQuerySchema = PageQuerySchema.extend({ passId: IdSchema.optional() });
export const ProfileSharingItemSchema = z.strictObject({
  requestId: IdSchema,
  passId: IdSchema,
  templateName: z.string(),
  state: z.enum(['upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired']),
  required: z.boolean(),
  askAt: z.enum(['when_added', 'first_scan']),
  policy: ProfileSharingPolicySchema,
});
export const ProfileSharingListSchema = pageOf(ProfileSharingItemSchema);
export type ProfileSharingItem = z.infer<typeof ProfileSharingItemSchema>;
