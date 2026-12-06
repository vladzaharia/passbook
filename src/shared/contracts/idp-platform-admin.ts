import { z } from 'zod';
import { IdSchema, pageOf, TimestampSchema } from './common.ts';
/** The result of making or ending a platform admin. `group`: `in` the Polaris ID group now, `queued` when the group change waits (frozen or unreachable), `external` when PassBook did not add the membership. */
export const PlatformAdminResultSchema = z.object({
  userId: IdSchema,
  platformAdmin: z.boolean(),
  group: z.enum(['in', 'queued', 'external', 'none']),
});
export type PlatformAdminResult = z.infer<typeof PlatformAdminResultSchema>;

/** `polaris_id`: in the group in Polaris ID with no PassBook grant yet; an admin confirms it by adding it. */
export const PlatformAdminMemberSchema = z.object({
  subject: z.string(),
  userId: IdSchema.nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  /** Named in the configuration pin; cannot be removed here. */
  pinned: z.boolean(),
  source: z.enum(['passbook', 'polaris_id']),
  createdAt: TimestampSchema.nullable(),
  /** The Polaris ID group change is still owed (PassBook added it and has not removed it yet). */
  pending: z.boolean(),
});
export type PlatformAdminMember = z.infer<typeof PlatformAdminMemberSchema>;
export const PlatformAdminMemberListSchema = pageOf(PlatformAdminMemberSchema);

/**
 * `group=remove_external` also takes the account out of the Polaris ID admin group when PassBook did not add it
 * (an admin seeded at launch, or one added in Polaris ID). Audited as `idp.remove_external`.
 */
export const RemovePlatformAdminQuerySchema = z.object({
  group: z.enum(['remove_external']).optional(),
});

/** A user to make a platform admin, or confirm when they are already in the group in Polaris ID. */
export const AddPlatformAdminSchema = z.strictObject({ userId: IdSchema });
