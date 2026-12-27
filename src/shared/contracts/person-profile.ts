import { z } from 'zod';
import { IdSchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';

export const ProfileSetupSchema = z.strictObject({
  state: z.literal('setup'),
  signInUrl: z.literal('/auth/oidc/start?next=/account'),
});

export const ProfileETagSchema = z.string().regex(/^"[A-Za-z0-9_-]{43}"$/);
export const PreferredNameSchema = PlainLineSchema(80);
export const PersonalProfileSchema = z.strictObject({
  state: z.literal('ready'),
  etag: ProfileETagSchema,
  preferredNameChangedAt: TimestampSchema.nullable(),
  fields: z.strictObject({ preferredName: PreferredNameSchema.nullable() }),
});
export const MyProfileSchema = z.discriminatedUnion('state', [
  ProfileSetupSchema,
  PersonalProfileSchema,
]);
export const EditProfileSchema = z.strictObject({
  preferredName: PreferredNameSchema.nullable(),
});
export const SavedProfileSchema = z.strictObject({ etag: ProfileETagSchema });
export type EditProfile = z.infer<typeof EditProfileSchema>;
export type MyProfile = z.infer<typeof MyProfileSchema>;
export type PersonalProfile = z.infer<typeof PersonalProfileSchema>;
export const ProfileActivitySchema = z.strictObject({
  id: IdSchema,
  field: z.enum(['preferred_name']),
  operation: z.enum(['set', 'remove']),
  createdAt: TimestampSchema,
});
export const ProfileActivityListSchema = pageOf(ProfileActivitySchema);
export type ProfileActivity = z.infer<typeof ProfileActivitySchema>;
export const ProfileHistoryQuerySchema = z.strictObject({ field: z.literal('preferred_name') });
export const ProfileHistorySchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        revision: z.number().int().positive(),
        changedAt: TimestampSchema,
        value: PreferredNameSchema.nullable(),
      }),
    )
    .max(12),
});
export type ProfileHistory = z.infer<typeof ProfileHistorySchema>;
