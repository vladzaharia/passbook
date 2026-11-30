import { ConflictError } from '../../platform/errors.ts';
import { orgDefaultIdentityId } from '../orgs/repo.ts';
import type { BrandScope } from './env-identity.ts';
import { getIdentityRow } from './repo.ts';
import { brandPassIdentityId } from './repo-brand.ts';

/** An explicit ID names the brand's own, the org's (brand NULL) or a platform one; another brand's is refused. */
export async function requireBrandOf(
  db: D1Database,
  identityId: string,
  opts: BrandScope | undefined,
): Promise<void> {
  if (!opts) return;
  const row = await getIdentityRow(db, identityId);
  if (row?.brand_id && row.brand_id !== opts.brandId)
    throw new ConflictError('This identity belongs to another brand.', 'IDENTITY_BRAND_MISMATCH');
}

/**
 * The identities a new pass tries in order (2.2): the brand's own live ID, then the org default. The caller
 * falls through on a retired one and refuses on an expired one, so a pass never lands on another pass type.
 */
export async function orderedCandidates(
  db: D1Database,
  orgId: string,
  opts: BrandScope | undefined,
): Promise<string[]> {
  const own = opts?.brandId ? await brandPassIdentityId(db, orgId, opts.brandId) : null;
  const defaultId = await orgDefaultIdentityId(db, orgId);
  // A default set before brand IDs were refused there never signs for another brand.
  const orgDefault =
    defaultId && !(await getIdentityRow(db, defaultId))?.brand_id ? defaultId : null;
  return [own, orgDefault].filter((id): id is string => !!id);
}
