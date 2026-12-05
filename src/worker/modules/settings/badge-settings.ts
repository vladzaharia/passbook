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
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgIdOfScope, registryFor } from './registry.ts';
import { orgConfigRevisionStmt, orgSettingsStmt, type SettingRow } from './repo.ts';

export interface SettingWarning {
  key: string;
  code: 'BADGES_ON' | 'LEVEL_LOWERED_TO_LOW';
  message: string;
}

export interface BadgeChange {
  /** The save weakens the policy (or flips the badge switch): a fresh Polaris ID step-up. */
  stepUp: boolean;
  warnings: SettingWarning[];
  /** The org's `config_revision` the decision was read at; the write fences on it. Absent when no policy key is saved. */
  configRevision?: number;
}

const POLICY_KEYS: readonly string[] = [
  'scan.badges.enabled',
  'scan.levels.signIn',
  'scan.levels.approve',
  'scan.levels.access',
  'scan.overrideFactor',
  'scan.overrideBudgetPerHour',
];

/** Whether a save touches a badge policy key at all. */
export const touchesBadgePolicy = (values: unknown): boolean =>
  typeof values === 'object' &&
  values !== null &&
  Object.keys(values).some((key) => POLICY_KEYS.includes(key));

/**
 * The policy keys (stored or default) and the org's `config_revision`, in one batch: a commit that
 * fences on `epochIs('orgs', orgId, 'config_revision', configRevision)` fails if the policy moved since.
 * Never the 5 s settings cache.
 */
async function snapshot(
  ctx: ServiceContext,
  orgId: string,
): Promise<{ values: Record<string, unknown>; configRevision: number }> {
  const db = ctx.env.DB;
  const [rev, rows] = await db.batch([
    orgConfigRevisionStmt(db, orgId),
    orgSettingsStmt(db, orgId),
  ]);
  const configRevision = (rev?.results[0] as { config_revision: number } | undefined)
    ?.config_revision;
  if (configRevision === undefined)
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const stored = new Map(((rows?.results ?? []) as SettingRow[]).map((r) => [r.key, r.value]));
  const registry = registryFor(`org:${orgId}`);
  const values: Record<string, unknown> = {};
  for (const key of POLICY_KEYS) {
    const def = registry.get(key);
    const raw = stored.get(key);
    const parsed = raw === undefined ? undefined : def?.schema.safeParse(JSON.parse(raw));
    values[key] = parsed?.success ? parsed.data : def?.default;
  }
  return { values, configRevision };
}

const LEVEL_KEYS: readonly string[] = ['scan.levels.signIn', 'scan.levels.approve'];

/** `top` is the Polaris ID passkey level, for an admin principal only: staff cannot reach it, so it is not a minimum. */
function refuseTop(values: Record<string, unknown>): void {
  const message = 'Top is for admins only. Choose Low, Medium or High.';
  const issues = LEVEL_KEYS.filter((key) => values[key] === 'top').map((path) => ({
    path,
    code: 'SCAN_LEVEL_TOP_REFUSED',
    message,
  }));
  if (issues.length) throw new ValidationError(message, issues, 'SCAN_LEVEL_TOP_REFUSED');
}

/** What a save of `values` would do to the badge policy: step-up and warnings. Nothing is written. */
export async function badgeChange(
  ctx: ServiceContext,
  scope: string,
  values: Record<string, unknown>,
): Promise<BadgeChange> {
  const orgId = orgIdOfScope(scope);
  refuseTop(values);
  const keys = Object.keys(values).filter((key) => POLICY_KEYS.includes(key));
  if (orgId === null || keys.length === 0) return { stepUp: false, warnings: [] };
  const { values: current, configRevision } = await snapshot(ctx, orgId);
  const out: BadgeChange = { stepUp: false, warnings: [], configRevision };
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

/** The org's badge policy and the `config_revision` it was read at (fence a commit on it). */
export async function readBadgePolicy(
  ctx: ServiceContext,
  orgId: string,
): Promise<{ policy: BadgePolicy; configRevision: number }> {
  const { values: v, configRevision } = await snapshot(ctx, orgId);
  return {
    policy: {
      enabled: v['scan.badges.enabled'] === true,
      levels: {
        signIn: v['scan.levels.signIn'] as AssuranceLevel,
        approve: v['scan.levels.approve'] as AssuranceLevel,
        access: v['scan.levels.access'] as 'low' | 'medium',
      },
      overrideFactor: v['scan.overrideFactor'] as BadgePolicy['overrideFactor'],
      overrideBudgetPerHour: v['scan.overrideBudgetPerHour'] as number,
    },
    configRevision,
  };
}

/**
 * What an action needs now: max(the org's setting, the session's own minimum), with the
 * `config_revision` it was read at. A session never lowers it.
 */
export async function effectiveLevel(
  ctx: ServiceContext,
  orgId: string,
  action: AssuranceAction,
  session?: AssuranceLevel,
): Promise<{ level: AssuranceLevel; configRevision: number }> {
  const { values, configRevision } = await snapshot(ctx, orgId);
  const stored = values[MINIMUM_SETTING[action]];
  const org = (typeof stored === 'string' ? stored : DEFAULT_MINIMUMS[action]) as AssuranceLevel;
  return { level: effectiveMinimum(org, session), configRevision };
}
