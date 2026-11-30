import { ADVANCED_ORG_ROLES } from '../../../shared/contracts/entitlements/area-team.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { FeatureNotIncludedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * Assigning a role outside the basic set needs `roles.advanced`. Only roles the member does not hold yet count,
 * so a member keeps an advanced role after a downgrade. Never waived in Test: roles are org-wide.
 */
export async function assertRolesEntitled(
  ctx: ServiceContext,
  orgId: string,
  roles: readonly string[],
  held: readonly string[] = [],
): Promise<void> {
  if (!roles.some((role) => ADVANCED_ORG_ROLES.includes(role) && !held.includes(role))) return;
  if (!isEntitled(await entitlementsOf(ctx, orgId), 'roles.advanced'))
    throw new FeatureNotIncludedError('roles.advanced', featureNotIncluded('roles.advanced'));
}
