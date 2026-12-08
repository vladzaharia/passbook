import { z } from 'zod';
import { IdSchema } from './common.ts';
import { OrgSsoConfigSchema } from './org-sso.ts';

/** An org keeps at most this many break-glass exemptions (a trigger enforces it). */
export const MAX_ORG_SSO_EXEMPTIONS = 2;

/** What turning enforcement on ended: counts only. */
export const OrgSsoRevokedSchema = z.object({
  apiKeys: z.number().int(),
  cli: z.number().int(),
  workbench: z.number().int(),
  sessions: z.number().int(),
});

export const OrgSsoEnforceResultSchema = z.object({
  config: OrgSsoConfigSchema,
  revoked: OrgSsoRevokedSchema,
});

export const OrgSsoExemptionSchema = z.object({
  userId: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  createdAt: z.number().int(),
  createdBy: z.string(),
});

export const OrgSsoExemptionListSchema = z.object({
  exemptions: z.array(OrgSsoExemptionSchema),
  limit: z.literal(MAX_ORG_SSO_EXEMPTIONS),
});

export const AddOrgSsoExemptionSchema = z.object({ userId: IdSchema });
export const OrgSsoExemptionParamSchema = z.object({ id: IdSchema, userId: IdSchema });

export const SuspendOrgSsoSchema = z.object({ reason: z.string().trim().min(3).max(500) });
