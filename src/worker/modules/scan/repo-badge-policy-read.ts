import {
  type AssuranceLevel,
  DEFAULT_MINIMUMS,
  MINIMUM_SETTING,
  OVERRIDE_BUDGET,
} from '../../../shared/contracts/assurance.ts';
import type { BadgePolicy } from '../../../shared/contracts/scan-badges.ts';
import { all, first } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The org's badge policy and the `config_revision` it was read at, never from the settings cache.
 * Same contract as BL8's `readBadgePolicy` (settings/badge-settings.ts); BL5 branches before BL8, so
 * this reads the same `settings` rows directly. At merge, point the callers at BL8's and delete this.
 */
export async function readBadgePolicy(
  ctx: ServiceContext,
  orgId: string,
): Promise<{ policy: BadgePolicy; configRevision: number }> {
  const db = ctx.env.DB;
  const rev = await first<{ config_revision: number }>(
    db,
    'SELECT config_revision FROM orgs WHERE id = ?',
    [orgId],
  );
  if (!rev) throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const rows = await all<{ key: string; value: string }>(
    db,
    'SELECT key, value FROM settings WHERE scope = ?',
    [`org:${orgId}`],
  );
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const read = (key: string): unknown => {
    const raw = stored.get(key);
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const level = (key: string, fallback: AssuranceLevel): AssuranceLevel => {
    const v = read(key);
    return v === 'low' || v === 'medium' || v === 'high' || v === 'top' ? v : fallback;
  };
  const access = level(MINIMUM_SETTING.access, DEFAULT_MINIMUMS.access);
  return {
    policy: {
      enabled: read('scan.badges.enabled') === true,
      levels: {
        signIn: level(MINIMUM_SETTING.signIn, DEFAULT_MINIMUMS.signIn),
        approve: level(MINIMUM_SETTING.approve, DEFAULT_MINIMUMS.approve),
        access: access === 'low' ? 'low' : 'medium',
      },
      overrideFactor: read('scan.overrideFactor') === 'dynamic' ? 'dynamic' : 'any',
      overrideBudgetPerHour:
        typeof read('scan.overrideBudgetPerHour') === 'number'
          ? (read('scan.overrideBudgetPerHour') as number)
          : OVERRIDE_BUDGET.default,
    },
    configRevision: rev.config_revision,
  };
}
