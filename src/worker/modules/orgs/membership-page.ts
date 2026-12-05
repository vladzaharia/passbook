import type { OrgMember, OrgRole } from '../../../shared/contracts/org-membership.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgRolesWithRule } from '../idp/org-rule-roles.ts';
import { listOrgMembers } from './membership-service.ts';

/** The member list and the roles that also add a person to a Polaris ID group. */
export async function listOrgMembersPage(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
): Promise<{ items: OrgMember[]; nextCursor: null; idpRoles: OrgRole[] }> {
  const items = await listOrgMembers(ctx, auth, orgId);
  return { items, nextCursor: null, idpRoles: await orgRolesWithRule(ctx, orgId) };
}
