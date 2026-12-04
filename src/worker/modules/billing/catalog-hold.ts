import {
  CATALOG_HOLD_HOURS,
  type CatalogImpact,
  type CatalogPublishHold,
  type PublishCatalog,
} from '../../../shared/contracts/catalog-publish.ts';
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
  type HoldRow,
  latestHold,
  openHoldOf,
  writeCancel,
  writeHold,
} from './repo-catalog-hold.ts';
import { presetIds } from './repo-catalog-publish-reads.ts';

const HOUR = 3_600_000;

export const audit = (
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

/** Only a strict `off` or `down` is safe to apply at once: `changed` may widen access and counts as a raise. */
export const raises = (c: { kind: string }) => c.kind !== 'off' && c.kind !== 'down';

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
  return { version, raises: changes.filter(raises).length, holdHours: CATALOG_HOLD_HOURS, changes };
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

/** Organizations on the plans the changes touch, each plan counted once. */
const orgsOf = (changes: CatalogImpact['changes']): number =>
  [...new Map(changes.map((c) => [c.preset, c.orgs]))].reduce((n, [, orgs]) => n + orgs, 0);

/** Holds a publish that raises a gate for 24 h and mails every platform admin. Null when nothing raises. */
export async function holdIfRaising(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
  input: PublishCatalog,
  docJson: string,
): Promise<CatalogPublishHold | null> {
  const impact = await impactOf(ctx, version);
  if (impact.raises === 0) return null;
  const raised = impact.changes.filter(raises);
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
    docJson,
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
    orgs: orgsOf(raised),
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
