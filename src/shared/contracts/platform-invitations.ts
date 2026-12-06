import { z } from 'zod';
import { IdSchema, PageQuerySchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';
import { GroupKeyParamSchema } from './idp-access.ts';
import { InvitationEmailSchema, OrgRoleSchema, roleSetProblem } from './org-membership.ts';
import { CreateOrgSchema } from './orgs.ts';

/** Organizations one platform invitation may bring. */
export const PLATFORM_INVITATION_MAX_ORGS = 10;

/** Polaris ID groups a platform invitation may carry: custom or adopted, at most five. */
export const PLATFORM_INVITATION_MAX_GROUPS = 5;

/**
 * Console roles of an existing-org row: omitted or empty when Console Access is not chosen (a staff-only row), one level
 * and its add-ons otherwise.
 */
const OrgRolesOptionalSchema = z
  .array(OrgRoleSchema)
  .max(OrgRoleSchema.options.length)
  .refine((roles) => new Set(roles).size === roles.length, 'Each role may appear only once.')
  .superRefine((roles, ctx) => {
    const problem = roles.length > 0 ? roleSetProblem(roles) : null;
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .default([]);

/**
 * The org a platform invitation brings: an existing org, or a new org the person becomes admin of. An existing org
 * takes `roles` (Console Access: a membership, the console group and a members seat) and/or `staff` (the scan staff
 * link only). With `staff` and no `roles` the person gets no membership in that org.
 */
export const PlatformInvitationOrgInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('existing'),
    orgId: IdSchema,
    roles: OrgRolesOptionalSchema,
    /** Also links the person as scan staff of this org at accept. */
    staff: z.boolean().default(false),
  }),
  z.strictObject({
    mode: z.literal('new'),
    name: CreateOrgSchema.shape.name,
    slug: CreateOrgSchema.shape.slug,
    /** The new org's Features; `standard` when omitted. */
    preset: CreateOrgSchema.shape.preset,
    staff: z.boolean().default(false),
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
    /** Also grants the personal-org role at accept. Signs the person in on its own. */
    personal: z.boolean().default(false),
    /** Also grants Platform Admin at the signed-in accept, which selects every role. A person with a step-up session only. */
    platformAdmin: z.boolean().default(false),
    /** The old single-org shape, still accepted for one deploy: read as `orgs: [org]`. */
    org: PlatformInvitationOrgInputSchema.optional(),
    /** Omitted: no org. Each org once; granted together at accept. */
    orgs: z.array(PlatformInvitationOrgInputSchema).max(PLATFORM_INVITATION_MAX_ORGS).default([]),
  })
  .refine((v) => v.org === undefined || v.orgs.length === 0, {
    message: 'Send orgs, not org and orgs.',
    path: ['orgs'],
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    (v.org ? [v.org] : v.orgs).forEach((o, i) => {
      const field = o.mode === 'existing' ? 'orgId' : 'slug';
      const key = `${o.mode}:${o.mode === 'existing' ? o.orgId : o.slug}`;
      if (o.mode === 'existing' && o.roles.length === 0 && !o.staff)
        ctx.addIssue({
          code: 'custom',
          message: 'Pick a level or an add-on, or choose Staff.',
          path: ['orgs', i, 'roles'],
        });
      if (seen.has(key))
        ctx.addIssue({
          code: 'custom',
          message: 'Each organization once.',
          path: ['orgs', i, field],
        });
      seen.add(key);
    });
  })
  .transform(({ org, orgs, ...v }) => ({ ...v, orgs: org ? [org] : orgs }))
  .refine(
    (v) =>
      v.developer ||
      v.support ||
      v.personal ||
      v.platformAdmin ||
      v.groups.length > 0 ||
      v.orgs.length > 0,
    'Choose developer access, support, personal access, a group or an organization.',
  )
  .refine((v) => !v.support || v.developer || v.platformAdmin || v.orgs.length > 0, {
    message: 'Support needs developer access or an organization.',
    path: ['support'],
  });
export type CreatePlatformInvitation = z.infer<typeof CreatePlatformInvitationSchema>;

export const PlatformInvitationStateSchema = z.enum(['pending', 'accepted', 'expired', 'revoked']);

/** `state` narrows the list; `cursor` continues it. */
export const PlatformInvitationListQuerySchema = PageQuerySchema.extend({
  state: PlatformInvitationStateSchema.optional(),
});

const PlatformInvitationOrgViewSchema = z.object({
  mode: z.enum(['existing', 'new']),
  id: IdSchema.nullable(),
  name: z.string(),
  roles: z.array(OrgRoleSchema),
  staff: z.boolean(),
});

export const PlatformInvitationSchema = z.object({
  id: IdSchema,
  email: z.string(),
  name: z.string().nullable(),
  groups: z.array(z.string()),
  developer: z.boolean(),
  support: z.boolean(),
  personal: z.boolean(),
  platformAdmin: z.boolean(),
  /**
   * Null without an org. `id` is the existing org, or the new org once accepted (null before); a new org's `roles`
   * are `org_admin`.
   */
  org: PlatformInvitationOrgViewSchema.nullable(),
  /** Every org, the first one as `org`. */
  orgs: z.array(PlatformInvitationOrgViewSchema),
  /**
   * `revoked` also covers an invitation whose paired org invitations have all been withdrawn, replaced or expired;
   * while one is still open the state stays `pending` (an accept that needs a withdrawn one fails).
   */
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
