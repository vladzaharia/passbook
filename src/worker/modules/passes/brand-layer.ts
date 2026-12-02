import { getBrand } from '../brands/repo.ts';
import type { PassOrg } from './repo-read-issuance.ts';

function objectOf(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

/**
 * The org as a build sees it for a pass of `brandId`: the brand's name replaces the org's (it becomes
 * `organizationName`, Google `issuerName` and Samsung `providerName`) and its branding overrides the org's.
 * A null brand is the organization itself. An archived brand keeps rendering with its last look.
 */
export async function brandedOrg(
  db: D1Database,
  org: PassOrg,
  brandId: string | null,
  log?: { warn: (event: string, fields: Record<string, unknown>) => void },
): Promise<PassOrg> {
  if (!brandId) return org;
  const brand = await getBrand(db, org.id, brandId);
  if (!brand) return org;
  let own: unknown = {};
  try {
    own = JSON.parse(brand.branding);
  } catch {
    log?.warn('brand.look_invalid', { orgId: org.id, brandId, code: 'BRAND_LOOK_PARSE' });
    own = {};
  }
  const branding = objectOf(own);
  // Tell a build where the brand's own images live: under the brand, not the org.
  for (const slot of ['logo', 'icon'] as const) {
    const image = branding[slot];
    if (image && typeof image === 'object') branding[slot] = { ...image, brandId: brand.id };
  }
  return {
    ...org,
    name: brand.name,
    personal: false,
    branding: { ...objectOf(org.branding), ...branding },
  };
}

/** The name holders read for a pass: its brand's, else the org's. */
export async function holderOrgName(
  db: D1Database,
  orgId: string,
  orgName: string | undefined,
  brandId: string | null,
): Promise<string> {
  const brand = brandId ? await getBrand(db, orgId, brandId) : null;
  return brand?.name ?? orgName ?? '';
}
