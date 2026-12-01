import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import type { Overlay } from '../../../shared/catalog/types.ts';
import type {
  AcceptOverlayInput,
  OverlayDto,
  OverlayTerms,
} from '../../../shared/contracts/billing-overlay.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  parseEntitlementValue,
} from '../../../shared/contracts/entitlements.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { startOfDay } from '../../../shared/zoned.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { orgIsDeveloper } from '../orgs/repo-entitlements.ts';
import { getOrgSettings } from '../settings/service.ts';
import { accountRow, activeSubscription } from './repo-accounts.ts';
import { latestPublishedVersion, loadCatalog } from './repo-catalog.ts';
import { activeOverlay, type OverlayRow, writeOverlay } from './repo-overlay.ts';
import { scheduledPurchases, scheduledSubscription } from './repo-plan-change.ts';
import { valueRanks } from './repo-projection.ts';

/** Keys sorted at every depth, so equal terms are equal text. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );

const termsOf = (r: OverlayRow): OverlayTerms => ({
  interval: r.interval,
  priceMinor: r.price_minor,
  termMonths: r.term_months,
  netDays: r.net_days,
  meters: JSON.parse(r.meters),
  includedAddons: JSON.parse(r.included_addons),
  values: JSON.parse(r.entitlement_values),
  contract: JSON.parse(r.contract),
});

/** The overlay as the rater reads it (`rateMonth({ plan: 'enterprise', overlay })`). */
export const overlayOf = (r: OverlayRow): Overlay => {
  const t = termsOf(r);
  return {
    id: r.id,
    orgId: r.org_id,
    catalogVersion: r.catalog_version,
    basePlan: 'enterprise',
    interval: t.interval,
    priceMinor: t.priceMinor,
    termMonths: t.termMonths,
    netDays: t.netDays,
    meters: t.meters,
    includedAddons: t.includedAddons,
    values: t.values,
    contract: t.contract,
    acceptedAt: r.accepted_at,
  };
};

const dtoOf = (r: OverlayRow): OverlayDto => ({
  id: r.id,
  orgId: r.org_id,
  catalogVersion: r.catalog_version,
  basePlan: 'enterprise',
  subscriptionId: r.subscription_id,
  terms: termsOf(r),
  note: r.note,
  acceptedAt: r.accepted_at,
});

const notFound = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');

/** The overlay in force for the org. */
export async function readOverlay(ctx: ServiceContext, orgId: string): Promise<OverlayDto> {
  const row = await activeOverlay(ctx.env.DB, orgId);
  if (!row) throw new NotFoundError('This organization has no custom plan.', 'OVERLAY_NOT_FOUND');
  return dtoOf(row);
}

/** The price per month: a year's price over twelve, compared without rounding. */
const belowFloor = (t: OverlayTerms, floorMinor: number): boolean =>
  t.priceMinor * (t.interval === 'month' ? 12 : 1) < floorMinor * 12;

async function checkValues(ctx: ServiceContext, values: OverlayTerms['values']): Promise<void> {
  const ranks = await valueRanks(ctx.env.DB);
  const bad = Object.entries(values).filter(([key, value]) => {
    if (!(ENTITLEMENT_KEYS as readonly string[]).includes(key)) return true;
    if (parseEntitlementValue(key as EntitlementKey, value) === undefined) return true;
    const ranked = [...ranks.keys()].some((k) => k.startsWith(`${key}\u0000`));
    return ranked ? !ranks.has(`${key}\u0000${JSON.stringify(value)}`) : !Number.isInteger(value);
  });
  if (bad.length)
    throw new ValidationError(
      'A value is not one the plan can hold.',
      bad.map(([key]) => ({ path: `terms.values.${key}`, message: 'Not a valid value.' })),
      'OVERLAY_VALUE_INVALID',
    );
}

/**
 * A platform admin accepts the negotiated terms of an Enterprise org. The overlay is stored and a subscription
 * on it replaces the org's own, from now; the entitlements follow through the grant layer. The same terms again
 * return the overlay in force. Below the plan floor a note is required.
 */
export async function acceptOverlay(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  orgId: string,
  input: AcceptOverlayInput,
): Promise<OverlayDto> {
  const db = ctx.env.DB;
  const [account, sub, version] = await Promise.all([
    accountRow(db, orgId),
    activeSubscription(db, orgId),
    latestPublishedVersion(db),
  ]);
  if (!account || !sub) throw notFound();
  if (!version) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  if (await orgIsDeveloper(db, orgId))
    throw new ValidationError(
      'That plan does not fit this organization type. Choose another plan.',
      [{ path: 'terms', message: 'Not available for this organization.' }],
      'PLAN_ORG_KIND_MISMATCH',
    );
  const t: OverlayTerms = {
    ...input.terms,
    includedAddons: [...input.terms.includedAddons].sort((a, b) =>
      a.addonId.localeCompare(b.addonId),
    ),
  };
  const stored = {
    interval: t.interval,
    priceMinor: t.priceMinor,
    termMonths: t.termMonths,
    netDays: t.netDays,
    meters: canon(t.meters),
    includedAddons: canon(t.includedAddons),
    values: canon(t.values),
    contract: canon(t.contract),
  };
  const current = await activeOverlay(db, orgId);
  if (
    current &&
    current.interval === stored.interval &&
    current.price_minor === stored.priceMinor &&
    current.term_months === stored.termMonths &&
    current.net_days === stored.netDays &&
    current.meters === stored.meters &&
    current.included_addons === stored.includedAddons &&
    current.entitlement_values === stored.values &&
    current.contract === stored.contract
  )
    return dtoOf(current);

  const { catalog } = await loadCatalog(db, version);
  const unknown = t.includedAddons.filter((a) => !catalog.addons.some((c) => c.id === a.addonId));
  if (unknown.length)
    throw new ValidationError(
      'An included add-on is not in the catalog.',
      unknown.map((a) => ({
        path: 'terms.includedAddons',
        message: `Unknown add-on ${a.addonId}.`,
      })),
      'ADDON_NOT_FOUND',
    );
  await checkValues(ctx, t.values);
  const floor = catalog.plans.find((p) => p.id === 'enterprise')?.quoteFloorMinor ?? 0;
  const below = belowFloor(t, floor);
  if (below && !input.note)
    throw new ValidationError(
      'This price is below the plan floor. Add a note to accept it.',
      [{ path: 'note', message: 'Required below the plan floor.' }],
      'OVERLAY_BELOW_FLOOR',
    );

  const [scheduled, scheduledBuys] = await Promise.all([
    scheduledSubscription(db, orgId),
    scheduledPurchases(db, orgId),
  ]);
  const now = ctx.clock.now();
  const overlayId = ctx.ids.id();
  const zone = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  try {
    await writeOverlay(ctx, {
      orgId,
      admin,
      endId: sub.id,
      scheduledSubId: scheduled?.id ?? null,
      scheduledPurchaseIds: scheduledBuys.map((b) => b.id),
      accountRevision: account.revision,
      subscriptionId: ctx.ids.id(),
      overlayId,
      catalogVersion: version.version,
      terms: stored,
      note: input.note ?? null,
      by: await byUserOfCaller(db, admin),
      now,
      termEndsAt: startOfDay(holdEnd(now, zone, t.termMonths), zone),
      audit: {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_overlay_accept',
        targetType: 'org',
        targetId: orgId,
        detail: {
          overlay: overlayId,
          plan: { from: sub.plan_id, to: 'enterprise' },
          interval: t.interval,
          priceMinor: t.priceMinor,
          termMonths: t.termMonths,
          catalogVersion: version.version,
          ...(scheduled ? { droppedScheduled: scheduled.id } : {}),
          ...(below ? { belowFloor: true } : {}),
          ...(input.note ? { note: input.note } : {}),
        },
      },
    });
  } catch (error) {
    // A change that landed between the read and the write moved the subscription or the revision: the batch aborted whole.
    if (
      (error instanceof ConflictError && error.code === 'BILLING_CHANGED') ||
      classifyD1Error(error)?.kind === 'unique'
    )
      throw new ConflictError('The plan changed. Reload and retry.', 'BILLING_CHANGED');
    throw error;
  }
  ctx.log.info('billing.overlay_accepted', { orgId, overlayId });
  return readOverlay(ctx, orgId);
}
