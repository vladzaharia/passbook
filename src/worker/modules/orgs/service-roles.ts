import { ADVANCED_ORG_ROLES } from '../../../shared/contracts/entitlements/area-team.ts';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import {
  ORG_ADD_ONS,
  ORG_LEVELS,
  type OrgRole,
  type OrgRoleCatalog,
  type OrgRoleInfo,
} from '../../../shared/contracts/index.ts';
import { PRESET_LABEL } from '../../../shared/copy/entitlements/text.ts';
import { ROLE_BLURBS, ROLE_LABELS } from '../../../shared/copy/org-roles.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The first plan on the ladder that sets `roles.advanced`; legacy, developer and personal are not sold plans. */
function firstAdvancedPlan(): { id: string; name: string } | null {
  const def = entitlementDef('roles.advanced');
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    if (entitledValue('roles.advanced', def.presets[id])) return { id, name: PRESET_LABEL[id] };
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
