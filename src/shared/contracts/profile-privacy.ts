import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { PortraitHistorySchema } from './person-portraits.ts';
import {
  PersonalProfileSchema,
  ProfileETagSchema,
  ProfileHistorySchema,
} from './person-profile.ts';

export const ProfilePrivacySchema = z.strictObject({
  status: z.enum(['active', 'suspended', 'erased']),
  etag: ProfileETagSchema,
});

export const ProfilePrivacyChangeSchema = z.strictObject({
  expectedUserId: IdSchema,
  status: z.enum(['suspended', 'erased']),
});

export const ProfileExportSchema = z.strictObject({
  profile: PersonalProfileSchema,
  preferredNames: ProfileHistorySchema,
  portraits: PortraitHistorySchema,
  sharing: z
    .array(
      z.strictObject({
        orgId: IdSchema,
        passId: IdSchema,
        state: z.string().max(32),
        createdAt: TimestampSchema,
        lastAccess: TimestampSchema.nullable(),
      }),
    )
    .max(100),
});
