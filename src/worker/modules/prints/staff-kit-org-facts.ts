import type { Mode } from '../../../shared/contracts/common.ts';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import { valuesInMode } from '../../../shared/contracts/entitlements/test-waivable.ts';
import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { TrainingModuleId, TrainingRole } from '../../../shared/contracts/scan-practice.ts';
import { PRESET_LABEL } from '../../../shared/copy/entitlements/text.ts';
import { MODULE_PLAN_KEY, type SetupSignal } from '../../../shared/staff-training/module-types.ts';
import type { ApprovalMode } from '../../../shared/staff-training/rounds-b.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings, getPlatformSettings } from '../settings/service.ts';
import type { ModuleGates } from './staff-kit-signals.ts';

/** The role a plan can lock: Operators need the desk, the Lobby needs self check-in. */
const ROLE_PLAN_KEY: Partial<Record<TrainingRole, EntitlementKey>> = {
  desk: 'scanning.desk',
  kiosk: 'scanning.selfCheckIn',
};

export interface OrgFacts {
  gates: Required<Pick<ModuleGates, 'planOff' | 'planFor' | 'hidden'>>;
  /** Roles the plan does not include, with the plan that does. */
  roleGates: Partial<Record<TrainingRole, { key: string; plan?: string }>>;
  /** `nfc.enabled`: off drops the phone-tap line from the kit; it hides no module. */
  phoneTap: boolean;
  approvalMode: ApprovalMode;
  /** `scan.badges.enabled`. */
  badges: boolean;
}

/** The org-wide widening of two session signals: badges on count as badge sign-in; a Lobby that asks a manager produces approvals. */
export function withOrgSignals(
  signals: Set<SetupSignal>,
  org: Pick<OrgFacts, 'badges'>,
): Set<SetupSignal> {
  if (org.badges) signals.add('badge_signin');
  if (signals.has('lobby_paired')) signals.add('produces_needs_approval');
  return signals;
}

/** `scanning.rules:inout` is the key at one tier; the others are the key itself. */
const split = (k: string): [EntitlementKey, string | undefined] => {
  const [key, want] = k.split(':');
  return [key as EntitlementKey, want];
};

/** The first plan on the ladder that includes the key, as the Console names it. Legacy, developer and personal are not offered. */
function planOf(composite: string): string | undefined {
  const [key, want] = split(composite);
  const presets = entitlementDef(key).presets;
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    if (entitledValue(key, presets[id], want)) return PRESET_LABEL[id];
  }
  return undefined;
}

/** Plan and platform gates for guide modules (SK26 §2.4), for the org in this mode. */
export async function orgFacts(ctx: ServiceContext, orgId: string, mode: Mode): Promise<OrgFacts> {
  const [entitlements, platform, org] = await Promise.all([
    entitlementsOf(ctx, orgId),
    getPlatformSettings(ctx),
    getOrgSettings(ctx, orgId),
  ]);
  const values = valuesInMode(entitlements, mode);
  const has = (composite: string): boolean => {
    const [key, want] = split(composite);
    return entitledValue(key, values[key], want);
  };
  const planKeys = new Set<string>([
    ...Object.values(MODULE_PLAN_KEY),
    ...Object.values(ROLE_PLAN_KEY),
  ]);
  const planOff = new Set([...planKeys].filter((k) => !has(k)));
  const planFor: Record<string, string> = {};
  for (const k of planOff) {
    const plan = planOf(k);
    if (plan !== undefined) planFor[k] = plan;
  }
  const hidden = new Set<TrainingModuleId>();
  if (platform['nfc.tagsEnabled'] === false) hidden.add('tags');
  if (platform['print.enabled'] === false) hidden.add('printed');
  const roleGates: OrgFacts['roleGates'] = {};
  for (const [role, key] of Object.entries(ROLE_PLAN_KEY) as [TrainingRole, string][]) {
    if (!planOff.has(key)) continue;
    const plan = planFor[key];
    roleGates[role] = plan === undefined ? { key } : { key, plan };
  }
  return {
    gates: { planOff, planFor, hidden },
    roleGates,
    phoneTap: platform['nfc.enabled'] === true,
    approvalMode: org['scan.badges.enabled'] === true ? 'badge' : 'pin',
    badges: org['scan.badges.enabled'] === true,
  };
}
