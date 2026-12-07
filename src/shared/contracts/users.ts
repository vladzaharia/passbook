import { z } from 'zod';
import { ChannelSchema } from './channels.ts';
import { IdSchema, pageOf, RoleSchema, TimestampSchema } from './common.ts';
import { PassStatusSchema } from './passes.ts';

export const UserSchema = z.object({
  id: IdSchema,
  name: z.string().nullable(),
  primaryEmail: z.string().nullable(),
  status: z.enum(['active', 'disabled']),
  lastRoles: z.array(RoleSchema),
  createdAt: TimestampSchema,
  lastLoginAt: TimestampSchema.nullable(),
});
export const UserListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export const SignInMethodSchema = z.enum(['oidc', 'magic_link', 'breakglass', 'org_sso']);
export const UserSummarySchema = UserSchema.extend({
  /** Passes the user holds. */
  passCount: z.number().int().nonnegative().default(0),
  /** A Polaris ID identity, a verified email (email link), the break-glass token. */
  signInMethods: z.array(SignInMethodSchema).default([]),
});
export const UserListSchema = pageOf(UserSummarySchema);

export const UserDetailSchema = UserSchema.extend({
  signInMethods: z.array(SignInMethodSchema),
  emails: z.array(
    z.object({
      email: z.string(),
      verifiedVia: z.enum(['magic_link', 'oidc', 'admin']),
      verifiedAt: TimestampSchema,
    }),
  ),
  identities: z.array(
    z.object({
      provider: z.string(),
      subject: z.string(),
      emailClaim: z.string().nullable(),
      emailVerified: z.boolean(),
      groups: z.array(z.string()),
      lastUsedAt: TimestampSchema.nullable(),
    }),
  ),
  sessions: z.array(
    z.object({
      id: IdSchema,
      amr: z.enum(['oidc', 'magic_link', 'breakglass', 'org_sso']),
      roles: z.array(RoleSchema),
      createdAt: TimestampSchema,
      lastSeenAt: TimestampSchema,
      expiresAt: TimestampSchema,
      revokedAt: TimestampSchema.nullable(),
      userAgent: z.string().nullable(),
      /** The requester's own session. */
      current: z.boolean(),
      /** How it signed in: "Polaris ID", "Email link", "Break-glass". */
      method: z.string(),
    }),
  ),
  /** First 100 owned passes, title is no longer sent; `passCount` is the total. */
  passes: z.array(
    z.object({
      id: IdSchema,
      /** Deprecated: never sent (holder personalization). Read passes from GET /users/{id}/passes. */
      title: z.string().optional().meta({ deprecated: true }),
      templateName: z.string(),
      orgName: z.string(),
      status: PassStatusSchema,
    }),
  ),
  passCount: z.number().int().nonnegative(),
  recentAudit: z.array(
    z.object({
      id: z.number().int(),
      at: TimestampSchema,
      action: z.string(),
      actorType: z.string(),
      actorId: z.string().nullable(),
    }),
  ),
});
export const UpdateUserSchema = z.object({ status: z.enum(['active', 'disabled']) });
export const AddUserEmailSchema = z.object({ email: z.string().max(254) });

export const UserPassesQuerySchema = z.object({
  cursor: IdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
/** One pass of a person, in any organization. No holder personalization, title or link. */
export const UserPassSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  orgName: z.string(),
  /** Passes of a deleted organization are left out. */
  orgStatus: z.enum(['active', 'suspended']),
  /** The organization's own zone, for the dates below. */
  timeZone: z.string(),
  templateName: z.string(),
  status: PassStatusSchema,
  /** Owned: they claimed it. Waiting: issued to a verified address of theirs, not yet claimed. */
  holding: z.enum(['owned', 'waiting']),
  /** Wallets with an active copy. */
  channels: z.array(ChannelSchema),
  issuedAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export const UserPassListSchema = pageOf(UserPassSchema);
