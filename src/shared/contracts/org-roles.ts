import { z } from 'zod';
import { IdSchema } from './common.ts';
import { OrgCapabilitySchema, OrgRoleSchema } from './org-membership.ts';

export const OrgRolesParamsSchema = z.strictObject({ id: IdSchema });

export const OrgRoleInfoSchema = z.object({
  role: OrgRoleSchema,
  label: z.string(),
  /** What the role allows, one line. */
  summary: z.string(),
  /** Level 4 (Admin) down to 1 (Viewer); add-ons are 0. */
  rank: z.number().int().min(0).max(4),
  capabilities: z.array(OrgCapabilitySchema),
  /** Assigning the role needs the `roles.advanced` feature. */
  requiresAdvanced: z.boolean(),
  /** The org's plan lets it assign the role now. */
  available: z.boolean(),
  /** The first plan that includes the role; null when it is base or no plan has it. */
  includedFrom: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type OrgRoleInfo = z.infer<typeof OrgRoleInfoSchema>;

/** The role catalogue for a picker: one level (highest first), plus add-ons. Admin takes no add-ons. */
export const OrgRoleCatalogSchema = z.object({
  orgId: IdSchema,
  levels: z.array(OrgRoleInfoSchema),
  addOns: z.array(OrgRoleInfoSchema),
});
export type OrgRoleCatalog = z.infer<typeof OrgRoleCatalogSchema>;
