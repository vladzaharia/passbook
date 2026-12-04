import type {
  CatalogImpact,
  CatalogPublishHold,
  PublishCatalog,
} from '../../../shared/contracts/catalog-publish.ts';
import { CATALOG_HOLD_HOURS } from '../../../shared/copy/catalog-hold.ts';
import { entitlementImpact } from '../../../shared/entitlement-impact.ts';
import type { Actor } from '../../platform/actor.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { AuditEntry } from '../audit/types.ts';
import { byUserOf } from '../idp/actor.ts';
import { loadPresetValues } from '../orgs/presets-service.ts';
import { orgsOnPreset } from '../orgs/repo-presets.ts';
import { sendHoldMail } from './catalog-hold-mail.ts';
import { desiredValues } from './jobs-catalog-publish.ts';
import { getVersionRow } from './repo-catalog.ts';
import {
  dueHolds,
  type HoldRow,
  latestHold,
  openHoldOf,
  writeCancel,
  writeHold,
  writeHoldStart,
} from './repo-catalog-hold.ts';
import type { RunStart } from './repo-catalog-publish.ts';
import { presetIds } from './repo-catalog-publish-reads.ts';

const HOUR = 3_600_000;

const audit = (
  actorType: AuditEntry['actorType'],
  actorId: string | undefined,
  action: string,
  version: number,
  detail: Record<string, unknown>,
): AuditEntry => ({
  actorType,
  ...(actorId === undefined ? {} : { actorId }),
  action,
  targetType: 'catalog_version',
  targetId: String(version),
  detail,
});

/** Every change the version makes to a plan's gates, against what the plan's preset holds now. */
export async function impactOf(ctx: ServiceContext, version: number): Promise<CatalogImpact> {
  if (!(await getVersionRow(ctx.env.DB, version)))
    throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  const current = await loadPresetValues(ctx);
  const changes: CatalogImpact['changes'] = [];
  for (const preset of (await presetIds(ctx.env.DB, version)).sort()) {
    const next = await desiredValues(ctx, version, preset);
    const orgs = await orgsOnPreset(ctx.env.DB, preset);
    for (const c of entitlementImpact(current.get(preset) ?? {}, next).changes)
      changes.push({ key: c.key, preset, kind: c.kind, orgs });
  }
  const raises = changes.filter((c) => c.kind === 'on' || c.kind === 'up').length;
  return { version, raises, holdHours: CATALOG_HOLD_HOURS, changes };
}

export const holdDto = (h: HoldRow): CatalogPublishHold => ({
  held: true,
  holdId: h.id,
  version: h.version,
  movePrices: h.move_prices,
  noticeDays: h.notice_days,
  raises: JSON.parse(h.raises) as string[],
  scheduledFor: h.scheduled_for,
  createdAt: h.created_at,
  cancelledAt: h.cancelled_at,
  startedAt: h.started_at,
});

/** The open hold of a version, for the editor guard. */
export const isHeld = async (db: D1Database, version: number): Promise<boolean> =>
  (await openHoldOf(db, version)) !== null;

/** Holds a publish that raises a gate for 24 h and mails every platform admin. Null when nothing raises. */
export async function holdIfRaising(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
  input: PublishCatalog,
): Promise<CatalogPublishHold | null> {
  const impact = await impactOf(ctx, version);
  if (impact.raises === 0) return null;
  const raised = impact.changes.filter((c) => c.kind === 'on' || c.kind === 'up');
  const keys = [...new Set(raised.map((c) => c.key))];
  const now = ctx.clock.now();
  const hold = {
    id: ctx.ids.id(),
    version,
    movePrices: input.movePrices,
    noticeDays: input.noticeDays,
    raises: JSON.stringify(keys),
    scheduledFor: now + CATALOG_HOLD_HOURS * HOUR,
    by: await byUserOf(ctx.env.DB, admin),
    now,
  };
  try {
    await writeHold(
      ctx,
      admin,
      hold,
      audit(admin.actorType, admin.actorId, 'platform.catalog.publish_held', version, {
        ...input,
        raises: keys,
        scheduledFor: hold.scheduledFor,
      }),
    );
  } catch (e) {
    if (classifyD1Error(e)?.kind === 'unique')
      throw new ConflictError(
        'A catalog publish is on hold. Cancel it or wait for it to apply.',
        'CATALOG_PUBLISH_HELD',
      );
    throw e;
  }
  ctx.log.info('catalog.publish_held', { version, holdId: hold.id, raises: keys.length });
  await sendHoldMail(ctx, {
    version,
    keys,
    orgs: raised.reduce((n, c) => n + c.orgs, 0),
    at: hold.scheduledFor,
  });
  return holdDto((await openHoldOf(ctx.env.DB, version)) as HoldRow);
}

/** The newest hold of a version: open, cancelled or applied. */
export async function holdStatus(
  ctx: ServiceContext,
  version: number,
): Promise<CatalogPublishHold> {
  const hold = await latestHold(ctx.env.DB, version);
  if (!hold) throw new NotFoundError('No publish hold for this version.', 'CATALOG_HOLD_NOT_FOUND');
  return holdDto(hold);
}

/** Any platform admin cancels the open hold; the version stays a draft. */
export async function cancelHold(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
): Promise<CatalogPublishHold> {
  const hold = await openHoldOf(ctx.env.DB, version);
  if (!hold)
    throw new NotFoundError('No publish is on hold for this version.', 'CATALOG_HOLD_NOT_FOUND');
  await writeCancel(
    ctx,
    admin,
    hold.id,
    await byUserOf(ctx.env.DB, admin),
    audit(admin.actorType, admin.actorId, 'platform.catalog.publish_cancel', version, {
      holdId: hold.id,
    }),
  );
  ctx.log.info('catalog.publish_hold_cancelled', { version, holdId: hold.id });
  return holdStatus(ctx, version);
}

/** Cron `billing.catalog_hold_due`: publishes each due, uncancelled hold once and queues its run. */
export async function startDueHolds(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  for (const hold of await dueHolds(db, ctx.clock.now())) {
    const run: RunStart = {
      id: ctx.ids.id(),
      version: hold.version,
      kind: 'publish',
      movePrices: hold.move_prices,
      noticeDays: hold.notice_days,
      presetsTotal: (await presetIds(db, hold.version)).length,
      by: hold.created_by,
      now: ctx.clock.now(),
    };
    try {
      await writeHoldStart(
        ctx,
        hold,
        run,
        audit('system', undefined, 'platform.catalog.publish', hold.version, {
          movePrices: hold.move_prices,
          noticeDays: hold.notice_days,
          presets: run.presetsTotal,
          holdId: hold.id,
        }),
      );
    } catch (error) {
      // A cancel, a running publish or a version that moved on: the claim did not land, so the next tick looks again.
      ctx.log.warn('billing.catalog_hold_due', {
        code: 'CATALOG_HOLD_NOT_STARTED',
        holdId: hold.id,
        error,
      });
      continue;
    }
    await ctx.env.JOBS.send({ kind: 'catalog.publish_move', runId: run.id });
    ctx.log.info('billing.catalog_hold_due', {
      version: hold.version,
      holdId: hold.id,
      runId: run.id,
    });
  }
}
