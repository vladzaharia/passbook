import {
  DEFAULT_MINIMUMS,
  MINIMUM_SETTING,
  OVERRIDE_BUDGET,
} from '../../../shared/contracts/assurance.ts';
import { type BadgePolicy, BadgePolicySchema } from '../../../shared/contracts/scan-badges.ts';
import { batch, stmt } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The org's badge policy and the `config_revision` it was read at, never from the settings cache,
 * in one batch so the two agree. A stored value the schema refuses reads as its default.
 * Stand-in for BL8's `readBadgePolicy` (settings/badge-settings.ts): when BL8 lands, point the
 * callers at BL8's reader and delete this file.
 */
export async function readBadgePolicy(
  ctx: ServiceContext,
  orgId: string,
): Promise<{ policy: BadgePolicy; configRevision: number }> {
  const [rev, rows] = await batch(ctx.env.DB, [
    stmt(ctx.env.DB, 'SELECT config_revision FROM orgs WHERE id = ?', [orgId]),
    stmt(ctx.env.DB, 'SELECT key, value FROM settings WHERE scope = ?', [`org:${orgId}`]),
  ]);
  const revision = (rev?.results?.[0] as { config_revision: number } | undefined)?.config_revision;
  if (revision === undefined) throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const stored = new Map(
    ((rows?.results ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]),
  );
  const read = (key: string): unknown => {
    const raw = stored.get(key);
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const shape = BadgePolicySchema.shape;
  const pick = <T>(
    schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
    key: string,
    fallback: T,
  ): T => {
    const parsed = schema.safeParse(read(key));
    return parsed.success ? parsed.data : fallback;
  };
  const access = pick(shape.levels.shape.access, MINIMUM_SETTING.access, DEFAULT_MINIMUMS.access);
  return {
    policy: {
      enabled: read('scan.badges.enabled') === true,
      levels: {
        signIn: pick(shape.levels.shape.signIn, MINIMUM_SETTING.signIn, DEFAULT_MINIMUMS.signIn),
        approve: pick(
          shape.levels.shape.approve,
          MINIMUM_SETTING.approve,
          DEFAULT_MINIMUMS.approve,
        ),
        access: access === 'low' ? 'low' : 'medium',
      },
      overrideFactor: pick(shape.overrideFactor, 'scan.overrideFactor', 'any'),
      overrideBudgetPerHour: pick(
        shape.overrideBudgetPerHour,
        'scan.overrideBudgetPerHour',
        OVERRIDE_BUDGET.default,
      ),
    },
    configRevision: revision,
  };
}
