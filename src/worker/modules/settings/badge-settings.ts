import {
  type AssuranceAction,
  type AssuranceLevel,
  DEFAULT_MINIMUMS,
  effectiveMinimum,
  MINIMUM_SETTING,
  needsStepUp,
} from '../../../shared/contracts/assurance.ts';
import type { BadgePolicy } from '../../../shared/contracts/scan-badges.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgIdOfScope, registryFor } from './registry.ts';
import { listStored } from './service.ts';

export interface SettingWarning {
  key: string;
  code: 'BADGES_ON' | 'LEVEL_LOWERED_TO_LOW';
  message: string;
}

export interface BadgeChange {
  /** The save weakens the policy (or flips the badge switch): a fresh Polaris ID step-up. */
  stepUp: boolean;
  warnings: SettingWarning[];
}

const POLICY_KEYS: ReadonlySet<string> = new Set([
  'scan.badges.enabled',
  'scan.levels.signIn',
  'scan.levels.approve',
  'scan.levels.access',
  'scan.overrideFactor',
  'scan.overrideBudgetPerHour',
]);

/** Whether a save touches a badge policy key at all. */
export const touchesBadgePolicy = (values: unknown): boolean =>
  typeof values === 'object' &&
  values !== null &&
  Object.keys(values).some((key) => POLICY_KEYS.has(key));

/** The org's stored values over their defaults, read uncached (the 5 s cache never decides policy). */
async function currentValues(ctx: ServiceContext, orgId: string): Promise<Record<string, unknown>> {
  const entries = await listStored(ctx, `org:${orgId}`);
  return Object.fromEntries(entries.map((e) => [e.key, e.value]));
}

/** What a save of `values` would do to the badge policy: step-up and warnings. Nothing is written. */
export async function badgeChange(
  ctx: ServiceContext,
  scope: string,
  values: Record<string, unknown>,
): Promise<BadgeChange> {
  const orgId = orgIdOfScope(scope);
  const keys = Object.keys(values).filter((key) => POLICY_KEYS.has(key));
  const out: BadgeChange = { stepUp: false, warnings: [] };
  if (orgId === null || keys.length === 0) return out;
  const current = await currentValues(ctx, orgId);
  const registry = registryFor(scope);
  for (const key of keys) {
    // `null` resets to the default.
    const to = values[key] === null ? registry.get(key)?.default : values[key];
    const from = current[key];
    if (needsStepUp(key, from, to)) out.stepUp = true;
    if (key === 'scan.badges.enabled' && to === true && from !== true)
      out.warnings.push({ key, code: 'BADGES_ON', message: SCAN_BADGE_COPY.badgesOn });
    const level = key === 'scan.levels.signIn' || key === 'scan.levels.approve';
    if (level && to === 'low' && from !== 'low')
      out.warnings.push({
        key,
        code: 'LEVEL_LOWERED_TO_LOW',
        message: SCAN_BADGE_COPY.lowerWarning,
      });
  }
  return out;
}

/** The org's badge policy as the session and the settings page show it, read uncached. */
export async function readBadgePolicy(ctx: ServiceContext, orgId: string): Promise<BadgePolicy> {
  const v = await currentValues(ctx, orgId);
  return {
    enabled: v['scan.badges.enabled'] === true,
    levels: {
      signIn: v['scan.levels.signIn'] as AssuranceLevel,
      approve: v['scan.levels.approve'] as AssuranceLevel,
      access: v['scan.levels.access'] as 'low' | 'medium',
    },
    overrideFactor: v['scan.overrideFactor'] as BadgePolicy['overrideFactor'],
    overrideBudgetPerHour: v['scan.overrideBudgetPerHour'] as number,
  };
}

/** What an action needs now: max(the org's setting, the session's own minimum). A session never lowers it. */
export async function effectiveLevel(
  ctx: ServiceContext,
  orgId: string,
  action: AssuranceAction,
  session?: AssuranceLevel,
): Promise<AssuranceLevel> {
  const stored = (await currentValues(ctx, orgId))[MINIMUM_SETTING[action]];
  const org = (typeof stored === 'string' ? stored : DEFAULT_MINIMUMS[action]) as AssuranceLevel;
  return effectiveMinimum(org, session);
}
