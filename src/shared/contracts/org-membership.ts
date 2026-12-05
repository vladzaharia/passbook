import { z } from 'zod';
import { normalizeEmail, strictEmail } from '../email.ts';
import { INVITE_SECRET } from '../invitation-link.ts';
import { IdSchema, pageOf, TimestampSchema } from './common.ts';

/** Organization roles are separate from the platform session roles. */
export const OrgRoleSchema = z.enum([
  'org_admin',
  'manager',
  'pass_operator',
  'read_only',
  'integration_admin',
  'template_author',
  'template_reviewer',
  'billing',
]);
export type OrgRole = z.infer<typeof OrgRoleSchema>;

/** A member holds at most one level, highest first. Admin takes no add-ons. */
export const ORG_LEVELS = [
  'org_admin',
  'manager',
  'pass_operator',
  'read_only',
] as const satisfies readonly OrgRole[];
/** Add-ons stack on a level (or stand alone); they need `roles.advanced`. */
export const ORG_ADD_ONS = [
  'template_author',
  'template_reviewer',
  'integration_admin',
  'billing',
] as const satisfies readonly OrgRole[];

export const isOrgLevel = (role: string): boolean =>
  (ORG_LEVELS as readonly string[]).includes(role);

/** Why a role set breaks the level and add-on rules, or null when it holds. */
export function roleSetProblem(roles: readonly OrgRole[]): string | null {
  const levels = roles.filter(isOrgLevel);
  if (levels.length > 1) return 'Pick one level.';
  if (levels[0] === 'org_admin' && roles.length > 1) return 'Admin takes no add-ons.';
  if (roles.length === 0) return 'Pick a level or an add-on.';
  return null;
}

/** Reads of rows that predate the rules: keep the highest level, and only Admin when it is held. */
export function normalizeRoles(roles: readonly OrgRole[]): OrgRole[] {
  const level = ORG_LEVELS.find((candidate) => roles.includes(candidate));
  if (level === 'org_admin') return ['org_admin'];
  return roles.filter((role) => !isOrgLevel(role) || role === level);
}

/** Capabilities granted by organization roles and enforced by resource APIs. */
export const OrgCapabilitySchema = z.enum([
  'org:read',
  'org:manage',
  'members:read',
  'members:manage',
  'integrations:read',
  'integrations:manage',
  'templates:read',
  'templates:author',
  'templates:review',
  'templates:publish',
  'passes:read',
  'passes:operate',
  'messages:read',
  'messages:manage',
  'scanning:read',
  'scanning:manage',
  'audit:read',
  'logs:read',
  'billing:read',
  'billing:manage',
]);
export type OrgCapability = z.infer<typeof OrgCapabilitySchema>;

/** Shape only: stored rows that predate the level rules still read. */
export const OrgRolesSchema = z
  .array(OrgRoleSchema)
  .min(1)
  .max(OrgRoleSchema.options.length)
  .refine((roles) => new Set(roles).size === roles.length, 'Each role may appear only once.');

/** Writes: shape plus one level at most, no add-ons under Admin. */
export const OrgRolesWriteSchema = OrgRolesSchema.superRefine((roles, ctx) => {
  const problem = roleSetProblem(roles);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

export const OrgMembershipSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  orgName: z.string(),
  orgSlug: z.string(),
  /** The org is a personal org. Its owner sees it named "Personal" in their own list. */
  personal: z.boolean().default(false),
  /** A developer sandbox: it never holds Live, so the console opens it in Test. */
  testOnly: z.boolean().optional(),
  userId: IdSchema,
  roles: OrgRolesSchema,
  capabilities: z.array(OrgCapabilitySchema),
  createdAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
});
export type OrgMembership = z.infer<typeof OrgMembershipSchema>;
/** `nextCursor` is optional in the type only: the session fixtures in the web tests predate it. The server always sends it. */
export const OrgMembershipListSchema = pageOf(OrgMembershipSchema).extend({
  nextCursor: z.string().nullable().optional(),
});

/** A member as org managers see them: the person, not just the user id. */
export const OrgMemberSchema = OrgMembershipSchema.extend({
  userName: z.string().nullable(),
  /** The address to show; null for an account with no verified email (never the placeholder). */
  userEmail: z.string().nullable(),
  /** The Polaris ID owner paused this member's console access. Only present while paused. */
  accessPaused: z.boolean().optional(),
});
export type OrgMember = z.infer<typeof OrgMemberSchema>;
export const OrgMemberListSchema = pageOf(OrgMemberSchema).extend({
  /** Org roles that also add the person to a Polaris ID group by an org rule. Never names the group. */
  idpRoles: z.array(OrgRoleSchema).optional(),
});

export const OrgInvitationSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  email: z.string(),
  roles: OrgRolesSchema,
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
  acceptedAt: TimestampSchema.nullable(),
});
export type OrgInvitation = z.infer<typeof OrgInvitationSchema>;
export const OrgInvitationListSchema = pageOf(OrgInvitationSchema);

export const InvitationEmailSchema = z
  .string()
  .transform(normalizeEmail)
  .refine((email) => strictEmail(email) !== null, 'Enter a valid email address.');

export const InviteOrgMemberSchema = z.strictObject({
  email: InvitationEmailSchema,
  roles: OrgRolesWriteSchema,
});
export type InviteOrgMember = z.infer<typeof InviteOrgMemberSchema>;

export const ChangeOrgMemberRolesSchema = z.strictObject({ roles: OrgRolesWriteSchema });
export type ChangeOrgMemberRoles = z.infer<typeof ChangeOrgMemberRolesSchema>;

export const AcceptOrgInvitationSchema = z.strictObject({
  token: z.string().regex(INVITE_SECRET),
});
export const OrgInvitationPreviewSchema = z.object({ orgName: z.string() });

export const OrgMembershipParamSchema = z.object({ id: IdSchema, membershipId: IdSchema });
export const OrgInvitationParamSchema = z.object({ id: IdSchema, invitationId: IdSchema });
