import { ADVANCED_ORG_ROLES } from '../../../shared/contracts/entitlements/area-team.ts';
import { type OrgRole, roleSetProblem } from '../../../shared/contracts/org-membership.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { FeatureNotIncludedError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * A role set holds at most one level, and Admin no add-ons (`ROLE_SET_INVALID`).
 * Assigning an add-on needs `roles.advanced`. Only roles the member does not hold yet count,
 * so a member keeps an advanced role after a downgrade. Never waived in Test: roles are org-wide.
 */
export async function assertRolesEntitled(
  ctx: ServiceContext,
  orgId: string,
  roles: readonly string[],
  held: readonly string[] = [],
): Promise<void> {
  const problem = roleSetProblem(roles as readonly OrgRole[]);
  if (problem) throw new ValidationError(problem, [], 'ROLE_SET_INVALID');
  if (!roles.some((role) => ADVANCED_ORG_ROLES.includes(role) && !held.includes(role))) return;
  if (!isEntitled(await entitlementsOf(ctx, orgId), 'roles.advanced'))
    throw new FeatureNotIncludedError('roles.advanced', featureNotIncluded('roles.advanced'));
}
