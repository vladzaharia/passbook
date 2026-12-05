import { isOrgLevel, type OrgRole } from '@/shared/contracts/org-membership.ts';

export const ROLE_LABELS: Record<OrgRole, string> = {
  org_admin: 'Admin',
  manager: 'Manager',
  pass_operator: 'Issuer',
  read_only: 'Viewer',
  template_author: 'Designer',
  template_reviewer: 'Approver',
  integration_admin: 'Integrations',
  billing: 'Billing',
};
export const ROLES = Object.keys(ROLE_LABELS) as OrgRole[];

/** Admin stands alone: it covers the rest. */
export type ExclusiveRole = 'org_admin';

export function exclusiveOf(roles: readonly OrgRole[]): ExclusiveRole | null {
  return roles.includes('org_admin') ? 'org_admin' : null;
}

/** Admin replaces the others; another level replaces the held level; an add-on drops Admin. */
export function toggleRole(roles: readonly OrgRole[], role: OrgRole, on: boolean): OrgRole[] {
  if (!on) return roles.filter((r) => r !== role);
  if (role === 'org_admin') return [role];
  const rest = roles.filter((r) => r !== 'org_admin' && !(isOrgLevel(role) && isOrgLevel(r)));
  return [...rest, role];
}
