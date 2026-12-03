import { z } from 'zod';
import { IdSchema, PageQuerySchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';
import { GroupKeyParamSchema } from './idp-access.ts';
import {
  ChangeOrgMemberRolesSchema,
  InvitationEmailSchema,
  OrgRoleSchema,
} from './org-membership.ts';
import { CreateOrgSchema } from './orgs.ts';

/** Polaris ID groups a platform invitation may carry: custom or adopted, at most five. */
export const PLATFORM_INVITATION_MAX_GROUPS = 5;

/** The org a platform invitation brings: an existing org with org roles, or a new org the person becomes admin of. */
export const PlatformInvitationOrgInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('existing'),
    orgId: IdSchema,
    roles: ChangeOrgMemberRolesSchema.shape.roles,
  }),
  z.strictObject({
    mode: z.literal('new'),
    name: CreateOrgSchema.shape.name,
    slug: CreateOrgSchema.shape.slug,
    /** The new org's Features; `standard` when omitted. */
    preset: CreateOrgSchema.shape.preset,
  }),
]);
export type PlatformInvitationOrgInput = z.infer<typeof PlatformInvitationOrgInputSchema>;

export const CreatePlatformInvitationSchema = z
  .strictObject({
    email: InvitationEmailSchema,
    /** For the email greeting and the pending list; Polaris ID takes the name the person types. */
    name: PlainLineSchema(100).optional(),
    /** Group keys (custom or adopted). */
    groups: z
      .array(GroupKeyParamSchema.shape.key)
      .max(PLATFORM_INVITATION_MAX_GROUPS)
      .refine((keys) => new Set(keys).size === keys.length, 'Each group once.')
      .default([]),
    /** Also grants platform developer access, which needs a PassBook sign-in to accept. */
    developer: z.boolean().default(false),
    /** Also grants the platform support role at accept; needs developer or an org, which let the person sign in. */
    support: z.boolean().default(false),
    /** Also grants the personal-org role at accept; needs developer or an org. On by default when either is chosen. */
    personal: z.boolean().optional(),
    /** Omitted: no org. */
    org: PlatformInvitationOrgInputSchema.optional(),
  })
  .refine(
    (v) => v.developer || v.support || v.groups.length > 0 || v.org !== undefined,
    'Choose developer access, support, a group or an organization.',
  )
  .refine((v) => !v.support || v.developer || v.org !== undefined, {
    message: 'Support needs developer access or an organization.',
    path: ['support'],
  })
  .refine((v) => !v.personal || v.developer || v.org !== undefined, {
    message: 'Personal org access needs developer access or an organization.',
    path: ['personal'],
  })
  .transform((v) => ({ ...v, personal: v.personal ?? (v.developer || v.org !== undefined) }));
export type CreatePlatformInvitation = z.infer<typeof CreatePlatformInvitationSchema>;

export const PlatformInvitationStateSchema = z.enum(['pending', 'accepted', 'expired', 'revoked']);

/** `state` narrows the list; `cursor` continues it. */
export const PlatformInvitationListQuerySchema = PageQuerySchema.extend({
  state: PlatformInvitationStateSchema.optional(),
});

export const PlatformInvitationSchema = z.object({
  id: IdSchema,
  email: z.string(),
  name: z.string().nullable(),
  groups: z.array(z.string()),
  developer: z.boolean(),
  support: z.boolean(),
  personal: z.boolean(),
  /**
   * Null without an org. `id` is the existing org, or the new org once accepted (null before); a new org's `roles`
   * are `org_admin`.
   */
  org: z
    .object({
      mode: z.enum(['existing', 'new']),
      id: IdSchema.nullable(),
      name: z.string(),
      roles: z.array(OrgRoleSchema),
    })
    .nullable(),
  state: PlatformInvitationStateSchema,
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema,
  acceptedAt: TimestampSchema.nullable(),
  revokedAt: TimestampSchema.nullable(),
  /** The person, or the Platform key, that made it. A key's invitations end with the key. */
  createdBy: z.object({ kind: z.enum(['user', 'key']), id: IdSchema, name: z.string().nullable() }),
});
export type PlatformInvitation = z.infer<typeof PlatformInvitationSchema>;

/**
 * A created or resent invitation: the PassBook link is shown here once, only its hash is stored. A replay with the
 * same `Idempotency-Key` answers without it; revoke and send again if the first answer was lost.
 */
export const PlatformInvitationCreatedSchema = PlatformInvitationSchema.extend({
  link: z.string().optional(),
});
export type PlatformInvitationCreated = z.infer<typeof PlatformInvitationCreatedSchema>;

export const PlatformInvitationListSchema = pageOf(PlatformInvitationSchema);
