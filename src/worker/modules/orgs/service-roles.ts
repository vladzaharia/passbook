import { PLANS_V1 } from '../../../shared/catalog/v1.ts';
import { ADVANCED_ORG_ROLES } from '../../../shared/contracts/entitlements/area-team.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import {
  ORG_ADD_ONS,
  ORG_LEVELS,
  type OrgRole,
  type OrgRoleCatalog,
  type OrgRoleInfo,
} from '../../../shared/contracts/index.ts';
import { ROLE_BLURBS, ROLE_LABELS } from '../../../shared/copy/org-roles.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The first sold plan (on the catalog ladder, lowest first) that sets `roles.advanced`. */
function firstAdvancedPlan(): { id: string; name: string } | null {
  const def = entitlementDef('roles.advanced');
  const sold = PLANS_V1.filter((plan) => plan.rank !== null).sort(
    (a, b) => (a.rank ?? 0) - (b.rank ?? 0),
  );
  for (const plan of sold) {
    const value = def.presets[plan.id];
    if (entitledValue('roles.advanced', value)) return { id: plan.id, name: plan.name };
  }
  return null;
}

/** Levels and add-ons for a role picker, with what this org's plan allows. */
export async function readOrgRoleCatalog(
  ctx: ServiceContext,
  orgId: string,
): Promise<OrgRoleCatalog> {
  const advanced = isEntitled(await entitlementsOf(ctx, orgId), 'roles.advanced');
  const from = firstAdvancedPlan();
  const info = (role: OrgRole, rank: number): OrgRoleInfo => {
    const requiresAdvanced = ADVANCED_ORG_ROLES.includes(role);
    return {
      role,
      label: ROLE_LABELS[role],
      summary: ROLE_BLURBS[role],
      rank,
      capabilities: ROLE_GRANTS[role],
      requiresAdvanced,
      available: !requiresAdvanced || advanced,
      includedFrom: requiresAdvanced ? from : null,
    };
  };
  return {
    orgId,
    levels: ORG_LEVELS.map((role, i) => info(role, ORG_LEVELS.length - i)),
    addOns: ORG_ADD_ONS.map((role) => info(role, 0)),
  };
}
