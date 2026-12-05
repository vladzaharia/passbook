import { type OrgRole, OrgRoleSchema } from '../../../shared/contracts/org-membership.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ruleSourcesForRoles } from './repo-sources.ts';

/**
 * The org roles whose grant makes a live org rule of this org apply, asked of the apply path itself
 * (level ladder, Admin meets every rule, deleted groups and closed orgs excluded). No group key or name leaves here.
 */
export async function orgRolesWithRule(ctx: ServiceContext, orgId: string): Promise<OrgRole[]> {
  const flagged = await Promise.all(
    OrgRoleSchema.options.map(
      async (role) =>
        (await ruleSourcesForRoles(ctx.env.DB, orgId, JSON.stringify([role]))).length > 0,
    ),
  );
  return OrgRoleSchema.options.filter((_, i) => flagged[i]);
}
