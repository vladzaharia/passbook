import { presetValues } from '../../../shared/contracts/entitlements.ts';
import { type EntitlementValues, entitlementImpact } from '../../../shared/entitlement-impact.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { onEntitlementsChanged } from '../channels/entitlement-apply.ts';
import { assertFooterAllowed } from '../orgs/footer-rule.ts';
import { overrideMaps, parseValuesJson } from '../orgs/preset-values.ts';
import { loadPresetValues } from '../orgs/presets-service.ts';
import {
  orgEntitlementsRow,
  type PresetRow,
  presetRows,
  storedOverrides,
} from '../orgs/repo-entitlements.ts';
import { resolve } from '../orgs/service-entitlements.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { grantedValues } from './grants-effective.ts';
import { activeSubscription } from './repo-accounts.ts';
import { BATCH, dueOrgs, markProjection, valueRanks, writeProjection } from './repo-projection.ts';

/** Preset rows, preset values and ranks, loaded once for a batch of orgs. */
export interface Shared {
  metas: PresetRow[];
  presets: Map<string, EntitlementValues>;
  ranks: Map<string, number>;
}

export const loadShared = async (ctx: ServiceContext): Promise<Shared> => {
  const [metas, presets, ranks] = await Promise.all([
    presetRows(ctx.env.DB),
    loadPresetValues(ctx),
    valueRanks(ctx.env.DB),
  ]);
  return { metas, presets, ranks };
};

/**
 * Projects one org's subscription and purchases onto its entitlements: the preset follows a newer plan, the
 * pack grants are replaced, and the change is journaled as a platform save is (revision, audit row, channel
 * runs). Returns true when it wrote. A plan an admin has since overridden by saving the preset by hand is
 * left alone: the plan only moves the preset while it is newer than the org's last manual preset change.
 * A change of no effective value (a renewal moving `expires_at`) stores the grants and journals nothing.
 */
export async function projectOrg(
  ctx: ServiceContext,
  orgId: string,
  shared?: Shared,
): Promise<boolean> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const row = await orgEntitlementsRow(db, orgId);
  if (!row) return false;
  const [sub, { metas, presets, ranks }, overrides] = await Promise.all([
    activeSubscription(db, orgId),
    shared ?? loadShared(ctx),
    storedOverrides(db, orgId),
  ]);
  const target =
    sub && sub.plan_id !== row.preset && sub.starts_at >= row.preset_set_at
      ? metas.find((m) => m.preset === sub.plan_id)
      : undefined;
  if (
    target &&
    ((target.preset === 'developer') !== (row.preset === 'developer') ||
      (target.preset === 'personal') !== (row.preset === 'personal'))
  ) {
    ctx.log.error('billing.projection_skipped', { orgId, code: 'PLAN_PRESET_MISMATCH' });
    await markProjection(ctx, orgId, now);
    return false;
  }
  const currentMeta = metas.find((m) => m.preset === row.preset);
  const { all, standing } = overrideMaps(ctx, overrides, now);
  const gap = !!(currentMeta && row.preset_revision < currentMeta.revision - 1);
  // An org an earlier preset edit has not moved yet is still on the previous values: its move journals that change.
  const wasBase = gap
    ? presetValues('legacy')
    : currentMeta && row.preset_revision < currentMeta.revision
      ? parseValuesJson(ctx, currentMeta.previous_values)
      : (presets.get(row.preset) ?? {});
  const afterBase = presets.get(target?.preset ?? row.preset) ?? {};
  // The journal keeps an expired override until the expiry job removes it, so that job journals its end, once.
  const granted = await grantedValues(ctx, orgId, {
    wasBase: resolve(wasBase, all),
    afterBase: resolve(afterBase, all),
    holdBase: resolve(afterBase, standing),
    forbid: (r) => {
      if (r.key !== 'brand.mark') return false;
      try {
        assertFooterAllowed(target?.preset ?? row.preset, JSON.parse(r.value));
        return false;
      } catch (error) {
        if (error instanceof ValidationError) return true;
        throw error;
      }
    },
    now,
    ranks,
  });
  if (!target && !granted.grants) {
    // Due with nothing to write: a plan with no preset. Left alone for a while.
    if (sub && sub.plan_id !== row.preset && sub.starts_at >= row.preset_set_at)
      await markProjection(ctx, orgId, now);
    return false;
  }
  try {
    assertFooterAllowed(target?.preset ?? row.preset, granted.after['brand.mark']);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    ctx.log.error('billing.projection_skipped', { orgId, code: 'FOOTER_REQUIRED' });
    await markProjection(ctx, orgId, now);
    return false;
  }
  const impact = entitlementImpact(granted.was, granted.after);
  const journal = !!target || impact.changes.length > 0;
  const revision = row.revision + 1;
  try {
    await writeProjection(ctx, {
      orgId,
      revision: row.revision,
      now,
      preset: target ? { id: target.preset, revision: target.revision } : null,
      grants: granted.desired,
      stored: granted.stored,
      audit: journal
        ? {
            actorType: 'system',
            orgId,
            action: 'org.entitlements_update',
            targetType: 'org',
            targetId: orgId,
            detail: {
              via: 'billing',
              ...(gap ? { gap: true } : {}),
              ...(target ? { preset: { from: row.preset, to: target.preset } } : {}),
              grants: granted.desired.filter((r) => r.held === 0).length,
              held: granted.desired.filter((r) => r.held === 1).map((r) => r.source_id),
              changes: Object.fromEntries(
                impact.changes.map((c) => [
                  c.key,
                  { from: gap ? null : (c.from ?? null), to: c.to ?? null },
                ]),
              ),
              off: impact.counts.off,
              down: impact.counts.down,
              on: impact.counts.on,
              up: impact.counts.up,
              version: revision,
            },
          }
        : null,
    });
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'ENTITLEMENTS_CHANGED') {
      ctx.log.info('billing.projection_skipped', { orgId, code: 'ENTITLEMENTS_CHANGED' });
      return false;
    }
    throw error;
  }
  if (journal)
    await onEntitlementsChanged(ctx, orgId, granted.was, granted.after, 'system', revision, gap);
  ctx.log.info('billing.projected', { orgId, grants: granted.desired.length });
  return true;
}

/** Queries one tick may start; the other minute hooks share D1's 1,000 per invocation. */
const QUERY_CAP = 300;

/** Where the next tick resumes, kept in settings like the scan retention cursor so an isolate restart does not rewind it. */
const CURSOR = 'billing.cursor:projection';

/** Minute hook `billing.project_due`: orgs with projection work, a batch at a time, resuming after the last one handled and wrapping. */
export async function projectDueOrgs(
  ctx: ServiceContext,
  batch = BATCH,
  cap = QUERY_CAP,
): Promise<void> {
  const counter = countQueries(ctx.env);
  const counted: ServiceContext = { ...ctx, env: counter.env };
  const now = ctx.clock.now();
  const stored = await readSystemValue(counter.env.DB, CURSOR);
  let resumeAfter = typeof stored === 'string' ? stored : '';
  const due = await dueOrgs(counter.env.DB, now, batch, resumeAfter);
  if (due.length < batch)
    for (const o of await dueOrgs(counter.env.DB, now, batch - due.length, ''))
      if (!due.some((d) => d.org_id === o.org_id)) due.push(o);
  if (due.length === 0) {
    if (resumeAfter !== '') await writeSystemValue(counter.env.DB, CURSOR, '', now);
    return;
  }
  const shared = await loadShared(counted);
  for (const { org_id: orgId } of due) {
    if (counter.count() >= cap) {
      ctx.log.warn('billing.projection_budget', { code: 'BILLING_PROJECTION_BUDGET' });
      break;
    }
    resumeAfter = orgId;
    try {
      await projectOrg(counted, orgId, shared);
    } catch (error) {
      ctx.log.error('billing.projection_failed', {
        orgId,
        code: 'BILLING_PROJECTION_FAILED',
        error,
      });
      await markProjection(ctx, orgId, now).catch((e) =>
        ctx.log.error('billing.projection_failed', {
          orgId,
          code: 'BILLING_PROJECTION_FAILED',
          error: e,
        }),
      );
    }
  }
  await writeSystemValue(counter.env.DB, CURSOR, resumeAfter, now);
}
