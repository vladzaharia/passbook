import { z } from 'zod';

export const ORG_SSO_STATES = ['draft', 'tested', 'enabled', 'enforced', 'suspended'] as const;
export const MAX_ORG_SSO_DOMAINS = 10;
/** A domain is current while its last good DNS check is under this old. */
export const ORG_SSO_DOMAIN_WINDOW_MS = 50 * 3_600_000;
/** The prefix of the TXT record's name and value. */
export const ORG_SSO_TXT_LABEL = '_passbook-verify';
export const ORG_SSO_TXT_PREFIX = 'passbook-verify=';

const LABEL = '(?!-)[a-z0-9-]{1,63}(?<!-)';
export const OrgSsoDomainNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(new RegExp(`^${LABEL}(\\.${LABEL})+$`), 'Enter a domain such as example.com.');

export const OrgSsoIssuerSchema = z
  .string()
  .trim()
  .max(300)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
    } catch {
      return false;
    }
  }, 'Enter the issuer URL: https, with no query or fragment.');

/** The secret is write-only: send it to set or replace it, never read it back. */
export const PutOrgSsoSchema = z.object({
  issuer: OrgSsoIssuerSchema,
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().min(8).max(2000).optional(),
  domains: z.array(OrgSsoDomainNameSchema).min(1).max(MAX_ORG_SSO_DOMAINS),
});

export const OrgSsoDomainSchema = z.object({
  domain: z.string(),
  /** The TXT record to publish: name and value. */
  recordName: z.string(),
  recordValue: z.string(),
  verifiedAt: z.number().int().nullable(),
  lastCheckedAt: z.number().int().nullable(),
  state: z.enum(['pending', 'current', 'stale', 'suspended']),
});

export const OrgSsoConfigSchema = z.object({
  orgId: z.string(),
  state: z.enum(ORG_SSO_STATES),
  issuer: z.string(),
  clientId: z.string(),
  secretSet: z.literal(true),
  version: z.number().int(),
  testedAt: z.number().int().nullable(),
  domains: z.array(OrgSsoDomainSchema),
  updatedAt: z.number().int(),
});

export const OrgSsoCheckSchema = z.object({ checked: z.number().int(), current: z.number().int() });

export const OrgSsoTestSchema = z.object({ url: z.string().url() });
