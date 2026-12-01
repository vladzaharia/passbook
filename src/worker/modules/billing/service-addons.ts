import { previewPurchase } from '../../../shared/billing/preview/index.ts';
import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import type { HeldAddonLine, RateInput } from '../../../shared/billing/rate/types.ts';
import { addonsFor, atOrAbove, keyIncludedOn } from '../../../shared/catalog/offers.ts';
import type { Addon, Catalog, PlanId } from '../../../shared/catalog/types.ts';
import type {
  AddonListDto,
  PurchaseBody,
  PurchasePreviewDto,
} from '../../../shared/contracts/billing-purchases.ts';
import { EVENT_PASS_DEFINITION } from '../../../shared/copy/billing.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { localDate, periodAt } from '../usage/periods.ts';
import { readUsage } from '../usage/read.ts';
import { overlayRateInput } from './rate-overlay.ts';
import { activeSubscription, type SubscriptionRow } from './repo-accounts.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { type PurchaseRowFull, standingPurchaseRows } from './repo-purchase.ts';

const DAY = 86_400_000;

/** Everything the add-on routes read about an org: its plan, catalog, month and what it holds. */
export interface PurchaseContext {
  orgId: string;
  sub: SubscriptionRow;
  catalog: Catalog;
  zone: string;
  now: number;
  periodEnd: number;
  /** 0-based local day of the period. */
  day: number;
  rows: PurchaseRowFull[];
  input: RateInput;
}

const notFound = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');

export async function loadPurchaseContext(
  ctx: ServiceContext,
  orgId: string,
): Promise<PurchaseContext> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const sub = await activeSubscription(db, orgId);
  if (!sub) throw notFound();
  const version = await getVersionRow(db, sub.catalog_version);
  if (!version) throw new NotFoundError('Catalog not found.', 'CATALOG_NOT_FOUND');
  const [{ catalog }, settings, rows, usage] = await Promise.all([
    loadCatalog(db, version),
    getOrgSettings(ctx, orgId),
    standingPurchaseRows(db, orgId),
    readUsage(ctx, orgId, undefined, 'live'),
  ]);
  const zone = resolveOrgTimeZone(settings['org.timeZone']);
  const period = periodAt(now, zone);
  const d = localDate(now, zone);
  const days = new Date(Date.UTC(d.y, d.m, 0)).getUTCDate();
  const dayOf = (ms: number) => localDate(ms, zone).d - 1;
  const inPeriod = (ms: number) => ms >= period.startMs && ms < period.endMs;
  const addons: HeldAddonLine[] = rows
    .filter((r) => r.status === 'active')
    .map((r) => ({
      id: r.addon_id,
      quantity: r.quantity,
      ...(inPeriod(r.starts_at) ? { fromDay: dayOf(r.starts_at) } : {}),
    }));
  const value = (m: string) => usage.meters.find((x) => x.meter === m)?.value ?? 0;
  const input: RateInput = {
    catalog,
    plan: sub.plan_id as PlanId,
    interval: sub.interval,
    days,
    usage: {
      live_passes: value('live_passes'),
      passes_issued: value('passes_issued'),
      emails: value('emails'),
    },
    addons,
    ...(sub.interval === 'year'
      ? {
          term: {
            starts: false,
            days: 365,
            daysLeft: Math.max(365 - Math.floor((now - sub.starts_at) / DAY), 0),
          },
        }
      : {}),
    ...(await overlayRateInput(db, orgId, sub)),
  };
  return { orgId, sub, catalog, zone, now, periodEnd: period.endMs, day: d.d - 1, rows, input };
}

const addonOf = (c: Catalog, id: string): Addon => {
  const a = c.addons.find((x) => x.id === id);
  if (!a) throw new NotFoundError('Add-on not found.', 'ADDON_NOT_FOUND');
  return a;
};

const includedOn = (c: Catalog, plan: PlanId, a: Addon): boolean =>
  a.includedFrom !== null && atOrAbove(c, plan, a.includedFrom);

/** Add-ons held now (not ending) that grant `key`. */
const holdsKey = (p: PurchaseContext, key: string): boolean =>
  p.rows.some(
    (r) =>
      r.status === 'active' &&
      r.ends_at === null &&
      addonOf(p.catalog, r.addon_id).grants.some((g) => g.key === key),
  );

export interface Buy {
  addonId: string;
  quantity: number;
  required: boolean;
}

/** The add-on and the add-ons it requires on this plan that the org does not have yet. */
export function resolveBuy(p: PurchaseContext, body: PurchaseBody): Buy[] {
  const plan = p.sub.plan_id as PlanId;
  const a = addonOf(p.catalog, body.addonId);
  if (includedOn(p.catalog, plan, a))
    throw new ConflictError('Your plan includes this add-on.', 'ADDON_INCLUDED');
  if (!a.sellable || !a.plans[plan])
    throw new ConflictError('This add-on is not sold on your plan.', 'ADDON_NOT_SOLD');
  if (body.quantity > 1 && !a.perUnit)
    throw new ValidationError('This add-on is bought once.', [
      { path: 'quantity', message: 'Must be 1.' },
    ]);
  const buys: Buy[] = [{ addonId: a.id, quantity: body.quantity, required: false }];
  for (const key of a.requires) {
    if (keyIncludedOn(p.catalog, plan, key) || holdsKey(p, key)) continue;
    const offer = addonsFor(p.catalog, plan, key);
    if (!offer) throw new ConflictError('This add-on is not sold on your plan.', 'ADDON_NOT_SOLD');
    for (const need of [offer.addon, ...offer.needs])
      if (!buys.some((b) => b.addonId === need.id) && need.sellable)
        buys.push({ addonId: need.id, quantity: 1, required: true });
  }
  return buys;
}

/** The month with the buy, rated as C3b's `previewPurchase`; AutoUp is off until C14 supplies its state. */
export function previewBuys(p: PurchaseContext, buys: Buy[], autoUpOn = false): PurchasePreviewDto {
  const lines: HeldAddonLine[] = buys.map((b) => ({
    id: b.addonId,
    quantity: b.quantity,
    fromDay: p.day,
  }));
  const prev = previewPurchase(p.input, lines, { autoUpOn });
  return {
    buys,
    lines: prev.lines,
    totalMinor: prev.totalMinor,
    deltaMinor: prev.totalMinor - rateMonth(p.input).total,
    nudge: prev.nudge,
    autoUpInstead: prev.autoUpInstead,
  };
}

export async function previewAddonPurchase(
  ctx: ServiceContext,
  orgId: string,
  body: PurchaseBody,
  autoUpOn = false,
): Promise<PurchasePreviewDto> {
  const p = await loadPurchaseContext(ctx, orgId);
  return previewBuys(p, resolveBuy(p, body), autoUpOn);
}

export async function listAddons(ctx: ServiceContext, orgId: string): Promise<AddonListDto> {
  const p = await loadPurchaseContext(ctx, orgId);
  const plan = p.sub.plan_id as PlanId;
  const heldQty = (id: string) =>
    p.rows
      .filter((r) => r.addon_id === id && r.status === 'active')
      .reduce((n, r) => n + r.quantity, 0);
  const includedIds = p.catalog.addons
    .filter((a) => includedOn(p.catalog, plan, a))
    .map((a) => a.id);
  const addons = p.catalog.addons
    .filter((a) => a.sellable && a.plans[plan] && !includedIds.includes(a.id))
    .map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      iconKey: a.iconKey,
      priceMinor: a.plans[plan]?.priceMinor ?? 0,
      perUnit: a.perUnit,
      needs: resolveBuy(p, { addonId: a.id, quantity: 1 })
        .filter((b) => b.required)
        .map((b) => b.addonId),
      held: heldQty(a.id),
    }));
  return { orgId, planId: plan, includedIds, addons, eventPassDefinition: EVENT_PASS_DEFINITION };
}
