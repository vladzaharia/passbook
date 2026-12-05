import type { RateLine } from '../../../shared/billing/rate/types.ts';
import type {
  PurchaseCreate,
  PurchaseDto,
  PurchasePreviewDto,
  PurchaseResultDto,
} from '../../../shared/contracts/billing-purchases.ts';
import { localDate as localIso } from '../../../shared/zoned.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { overAfterRemoval, refuseOverLimit } from './plan-change-limits.ts';
import {
  endPurchases,
  holdUntilOf,
  insertPurchases,
  type PurchaseRowFull,
  purchaseRowsByKey,
  standingPurchaseRows,
} from './repo-purchase.ts';
import {
  loadPurchaseContext,
  type PurchaseContext,
  previewBuys,
  resolveBuy,
} from './service-addons.ts';
import { purchaseOneOff } from './service-one-off.ts';

const dto = (r: PurchaseRowFull, zone: string): PurchaseDto => ({
  id: r.id,
  addonId: r.addon_id,
  quantity: r.quantity,
  status: r.status,
  renews: r.renews === 1,
  requiredBy: r.required_by,
  acceptedTotalMinor: r.accepted_total_minor,
  startsAt: r.starts_at,
  startsOn: localIso(r.starts_at, zone),
  endsAt: r.ends_at,
  endsOn: r.ends_at === null ? null : localIso(r.ends_at, zone),
});

export async function listPurchases(
  ctx: ServiceContext,
  orgId: string,
): Promise<PurchaseResultDto> {
  const p = await loadPurchaseContext(ctx, orgId);
  return { purchases: p.rows.map((r) => dto(r, p.zone)) };
}

/**
 * Buys an add-on and the add-ons it requires, priced together. The customer's accepted total must still be the
 * preview's. With AutoUp on and the trigger tipped the call is the move, which only `autoUp: true` takes (C14).
 */
export async function createPurchase(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  body: PurchaseCreate,
  key: string,
): Promise<PurchaseResultDto> {
  const orgId = authority.orgId;
  const p = await loadPurchaseContext(ctx, orgId);
  const prior = await purchaseRowsByKey(ctx.env.DB, orgId, key);
  if (prior.length) return { purchases: prior.map((r) => dto(r, p.zone)) };
  const buys = resolveBuy(p, body);
  const preview: PurchasePreviewDto = previewBuys(p, buys);
  if (preview.autoUpInstead) {
    if (!body.autoUp)
      throw new ConflictError(
        `${preview.autoUpInstead.plan} would move your plan instead. Confirm the move.`,
        'AUTOUP_INSTEAD',
      );
    throw new ConflictError('The AutoUp move is not available yet.', 'AUTOUP_UNAVAILABLE');
  }
  if (body.acceptedTotalMinor !== undefined && body.acceptedTotalMinor !== preview.totalMinor)
    throw new ConflictError('The price changed. Review the new total.', 'PREVIEW_CHANGED');
  const [main, ...needs] = buys;
  const mainId = ctx.ids.id();
  const oneOff = await purchaseOneOff(
    ctx,
    p,
    buys,
    mainId,
    preview.lines as readonly RateLine[],
    preview.deltaMinor,
  );
  const rows = [main, ...needs].map((b, i) => ({
    id: i === 0 ? mainId : ctx.ids.id(),
    catalogVersion: p.sub.catalog_version,
    addonId: b?.addonId ?? '',
    quantity: b?.quantity ?? 1,
    startsAt: p.now,
    requiredBy: i === 0 ? null : mainId,
    acceptedTotalMinor: preview.totalMinor,
    idempotencyKey: i === 0 ? key : `${key}:${b?.addonId}`,
    createdBy: authority.kind === 'session' ? authority.userId : null,
    statementLineId: oneOff?.lineIdFor((l) => l.addonId === b?.addonId) ?? null,
  }));
  try {
    await insertPurchases(
      ctx,
      authority,
      rows,
      {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_purchase',
        targetType: 'org',
        targetId: orgId,
        detail: {
          addons: buys.map((b) => ({ id: b.addonId, quantity: b.quantity })),
          totalMinor: preview.totalMinor,
          deltaMinor: preview.deltaMinor,
        },
      },
      oneOff,
    );
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') {
      const again = await purchaseRowsByKey(ctx.env.DB, orgId, key);
      if (again.length) return { purchases: again.map((r) => dto(r, p.zone)) };
    }
    throw error;
  }
  const after = await standingPurchaseRows(ctx.env.DB, orgId);
  return {
    purchases: after.filter((r) => rows.some((x) => x.id === r.id)).map((r) => dto(r, p.zone)),
  };
}

/** Held add-ons, not ending, that need a key only `row` still grants. */
export function dependantsOf(p: PurchaseContext, row: PurchaseRowFull): PurchaseRowFull[] {
  const grants = (id: string) => p.catalog.addons.find((a) => a.id === id)?.grants ?? [];
  const keys = grants(row.addon_id).map((g) => g.key);
  const standing = p.rows.filter((r) => r.status === 'active' && r.ends_at === null);
  return standing.filter((r) => {
    if (r.id === row.id) return false;
    const needs = p.catalog.addons.find((a) => a.id === r.addon_id)?.requires ?? [];
    return needs.some(
      (k) =>
        keys.includes(k) &&
        !standing.some((o) => o.id !== row.id && grants(o.addon_id).some((g) => g.key === k)),
    );
  });
}

/** Removal takes effect at the period's end; the add-on stays on until then. */
export async function removePurchase(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  id: string,
  both: boolean,
): Promise<PurchaseResultDto> {
  const orgId = authority.orgId;
  const p = await loadPurchaseContext(ctx, orgId);
  const row = p.rows.find((r) => r.id === id);
  if (!row) throw new NotFoundError('Purchase not found.', 'PURCHASE_NOT_FOUND');
  if (row.ends_at !== null || row.status !== 'active')
    return { purchases: p.rows.filter((r) => r.id === id).map((r) => dto(r, p.zone)) };
  const hold = await holdUntilOf(ctx.env.DB, p.sub.id);
  if (hold !== null && hold > p.now)
    throw new ConflictError('Your plan is on hold. Try again after it ends.', 'PLAN_HOLD');
  const dependants = dependantsOf(p, row);
  if (dependants.length && !both) {
    const names = dependants.map((d) => d.addon_id);
    throw new ConflictError(
      `${names.join(', ')} needs this add-on. Remove both.`,
      'ADDON_REQUIRED',
    );
  }
  const ids = [row.id, ...dependants.map((d) => d.id)];
  const c = await loadChangeContext(ctx, orgId);
  await refuseOverLimit(ctx.env.DB, c, c.sub.plan_id, overAfterRemoval(c, ids));
  await endPurchases(ctx, authority, ids, p.periodEnd, c.account.revision, {
    ...auditActor(actor),
    orgId,
    action: 'org.billing_purchase_remove',
    targetType: 'org',
    targetId: orgId,
    detail: { purchases: ids, endsAt: p.periodEnd },
  });
  const after = await standingPurchaseRows(ctx.env.DB, orgId);
  return { purchases: after.filter((r) => ids.includes(r.id)).map((r) => dto(r, p.zone)) };
}
