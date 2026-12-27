import type { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf } from './common.ts';
import { ProfileSharingPolicySchema } from './profile-sharing.ts';

export const ProfilePolicyQuerySchema = PageQuerySchema.extend({ orgId: IdSchema }).strict();
export type ProfilePolicyQuery = z.infer<typeof ProfilePolicyQuerySchema>;
export const ProfilePolicyPageSchema = pageOf(ProfileSharingPolicySchema);
export type ProfilePolicyPage = z.infer<typeof ProfilePolicyPageSchema>;
