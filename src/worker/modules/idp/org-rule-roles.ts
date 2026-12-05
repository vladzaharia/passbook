import { type OrgRole, OrgRoleSchema } from '../../../shared/contracts/org-membership.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liveRulesOfOrg } from './repo-group-rules.ts';

/** The org roles a live org rule of this org maps to a Polaris ID group. No group key or name leaves here. */
export async function orgRolesWithRule(ctx: ServiceContext, orgId: string): Promise<OrgRole[]> {
  const carried = new Set<OrgRole>();
  for (const rule of await liveRulesOfOrg(ctx.env.DB, orgId)) {
    // A rule without roles feeds from every role.
    const named: unknown =
      rule.org_roles === null ? OrgRoleSchema.options : JSON.parse(rule.org_roles);
    for (const role of OrgRoleSchema.array().parse(named)) carried.add(role);
  }
  return OrgRoleSchema.options.filter((role) => carried.has(role));
}
