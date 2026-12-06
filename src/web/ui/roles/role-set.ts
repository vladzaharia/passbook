import {
  isOrgLevel,
  ORG_ADD_ONS,
  ORG_LEVELS,
  type OrgRole,
} from '@/shared/contracts/org-membership.ts';
import type { OrgRoleInfo } from '@/shared/contracts/org-roles.ts';
import { ROLE_BLURBS, ROLE_LABELS } from '@/shared/copy/org-roles.ts';

export { ROLE_LABELS };
/** Levels highest first, then add-ons. */
export const ROLES: readonly OrgRole[] = [...ORG_LEVELS, ...ORG_ADD_ONS];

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

/** The highest level held, else null. */
export const levelOf = (roles: readonly OrgRole[]): OrgRole | null =>
  ORG_LEVELS.find((l) => roles.includes(l)) ?? null;

export const addOnsOf = (roles: readonly OrgRole[]): OrgRole[] =>
  roles.filter((r) => !isOrgLevel(r));

/** What the picker shows before the catalogue loads, or where no org is known: every role open. */
export function fallbackInfo(role: OrgRole): OrgRoleInfo {
  const rank = ORG_LEVELS.length - (ORG_LEVELS as readonly string[]).indexOf(role);
  return {
    role,
    label: ROLE_LABELS[role],
    summary: ROLE_BLURBS[role],
    rank: isOrgLevel(role) ? rank : 0,
    capabilities: [],
    requiresAdvanced: !isOrgLevel(role),
    available: true,
    includedFrom: null,
  };
}
