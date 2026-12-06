import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { OrgRoleSchema } from './org-membership.ts';

/** What the signed-in person can see of their own access: platform roles, then each organization. Only their own data. */
export const MyAccessPlatformRoleIdSchema = z.enum([
  'platform_admin',
  'developer',
  'console',
  'staff',
  'personal',
  'beta',
]);
export type MyAccessPlatformRoleId = z.infer<typeof MyAccessPlatformRoleIdSchema>;

/** Surfaces a platform role opens; the page words them. */
export const MyAccessOpensSchema = z.enum([
  'console',
  'developers',
  'workbench',
  'sandbox',
  'scanner',
  'personal_org',
  'early_features',
  'all_orgs',
]);

export const MyAccessPlatformRoleSchema = z.object({
  role: MyAccessPlatformRoleIdSchema,
  opens: z.array(MyAccessOpensSchema),
  /** `admin`: Platform Admin includes it. `grant`: a platform admin granted it. `staff_link`: a scan staff link. `group`: the sign-in group. */
  via: z.enum(['admin', 'grant', 'group', 'staff_link']),
  since: TimestampSchema.nullable(),
});

export const MyAccessAreaSchema = z.enum([
  'passes',
  'templates',
  'messages',
  'scanning',
  'team',
  'billing',
  'integrations',
]);
export const MyAccessLevelSchema = z.enum(['none', 'view', 'act', 'manage']);

export const MyAccessOrgSchema = z.object({
  id: IdSchema,
  name: z.string(),
  kind: z.enum(['org', 'personal', 'sandbox']),
  testOnly: z.boolean(),
  plan: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** The one level held, or null for add-ons only or a staff-only link. */
  level: OrgRoleSchema.nullable(),
  addOns: z.array(OrgRoleSchema),
  areas: z.array(z.object({ area: MyAccessAreaSchema, level: MyAccessLevelSchema })),
  staff: z
    .object({ station: z.enum(['door', 'desk', 'manager']), via: z.enum(['link', 'badge']) })
    .nullable(),
  via: z.object({
    kind: z.enum(['invitation', 'personal', 'sponsor', 'staff']),
    /** When the membership began; null for a staff-only org, whose link time is not recorded. */
    at: TimestampSchema.nullable(),
  }),
});

export const MyAccessSchema = z.object({
  platform: z.array(MyAccessPlatformRoleSchema),
  /** Platform Admin reaches every organization, not only those listed. */
  allOrgs: z.boolean(),
  orgs: z.array(MyAccessOrgSchema),
});
export type MyAccess = z.infer<typeof MyAccessSchema>;
