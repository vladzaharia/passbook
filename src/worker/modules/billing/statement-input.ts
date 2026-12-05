import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import type {
  AnnualTerm,
  EventPassBuy,
  HeldAddonLine,
  PlanChange,
  RateInput,
} from '../../../shared/billing/rate/types.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import type { Catalog, PlanId } from '../../../shared/catalog/types.ts';
import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { daysBetween, followingPeriod, type Period } from '../usage/periods.ts';
import { annualTerm } from './plan-change-input.ts';
import { overlayRateInput } from './rate-overlay.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { activeOverlay } from './repo-overlay.ts';
import { usagePeriodStarting } from './repo-period-due.ts';
import type { ChangeSubscription } from './repo-plan-change.ts';
import {
  creditsOpenAt,
  eventPassesEnding,
  periodUsage,
  purchasesHeldAt,
  subscriptionHistory,
} from './repo-statement-input.ts';

/** A billing period as the inputs need it: the usage period's bounds and zone, copied and never recomputed (D1). */
export interface InputPeriod {
  start_ms: number;
  end_ms: number;
  month: string;
  time_zone: string;
}

export interface StatementInputs {
  closing: RateInput;
  opening: RateInput;
  closingOverlayRevision: number | null;
  openingOverlayRevision: number | null;
  catalogVersion: number;
  /** The plan the org is on at the period end, after an AutoUp. */
  endPlan: PlanId;
  /** The subscription the period ends on; an AutoUp ends it. */
  endSub: ChangeSubscription;
  /** The next period's end: what the advance lines cover. */
  nextEndMs: number;
  /** What each credit had left in the table when it was read: a reservation compares and sets it (M1). */
  creditRemaining: ReadonlyMap<string, number>;
}

export interface InputOptions {
  /** An AutoUp the close is about to write: it is a change of the closing period and the opening plan (C14 order). */
  autoUpTo?: PlanId | null;
  /** Rate the closing period without credits (a late-usage diff compares lines, not what credits took). */
  credits?: boolean;
  /** What the statement being re-rated already holds of each credit: it counts as left (M1). */
  held?: ReadonlyMap<string, number>;
}

const dayDiff = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** When the subscription's annual term ends: stored, or twelve local months after it started. */
export const termEndOf = (sub: ChangeSubscription, zone: string): number =>
  sub.term_ends_at ?? startOfDay(holdEnd(sub.starts_at, zone, 12), zone);

/** The term the next period opens with: a renewal that falls in this period starts a new one. */
export function openingTerm(sub: ChangeSubscription, p: InputPeriod, fresh: boolean): AnnualTerm {
  const zone = p.time_zone;
  const termEnd = termEndOf(sub, zone);
  if (fresh || (termEnd > p.start_ms && termEnd <= p.end_ms)) {
    const days = Math.max(
      1,
      dayDiff(
        localDate(p.end_ms, zone),
        localDate(startOfDay(holdEnd(p.end_ms, zone, 12), zone), zone),
      ),
    );
    return { starts: true, days, daysLeft: days };
  }
  return annualTerm(sub, { startMs: p.end_ms }, zone);
}

/**
 * The event passes whose extra attendees fall due in the period (L5). Only those past their included count are
 * kept: the advance fee was billed when the pass was bought. A pass the rater cannot price (a plan or size outside
 * the catalog, extras quoted by hand) is left out rather than failing the close.
 */
function eventPassBuys(
  catalog: Catalog,
  rows: readonly { size: string; attendees: number }[],
  plans: readonly string[],
): EventPassBuy[] {
  const ep = catalog.eventPass;
  if (!plans.every((id) => ep.plans.includes(id as PlanId))) return [];
  return rows.flatMap((r) => {
    const size = ep.sizes.find((x) => x.id === r.size);
    return size && size.extraPer100Minor !== null && r.attendees > size.attendees
      ? [{ size: size.id, attendees: r.attendees }]
      : [];
  });
}

/**
 * The rating inputs of a period from rows only, never from the clock: `at` is the period end, so the same rows rate
 * the same way on a retry. `closing` is the period; `opening` is the next one, of which only the advance lines count.
 */
export async function loadStatementInputs(
  db: D1Database,
  orgId: string,
  p: InputPeriod,
  opts: InputOptions = {},
): Promise<StatementInputs> {
  const zone = p.time_zone;
  const period: Period = { month: p.month, startMs: p.start_ms, endMs: p.end_ms };
  const history = await subscriptionHistory(db, orgId, p.start_ms, p.end_ms);
  const started = history.filter((s) => s.starts_at < p.end_ms);
  const head = started[0];
  if (!head)
    throw new NotFoundError('The org has no subscription in the period.', 'SUBSCRIPTION_NOT_FOUND');
  const row = await getVersionRow(db, head.catalog_version);
  if (!row) throw new NotFoundError('The catalog is gone.', 'CATALOG_NOT_FOUND');
  const headCatalog = (await loadCatalog(db, row)).catalog;
  // A move from a plan that is never billed starts the chain: the D7 one-off billed the rest of that month.
  const billable = (s: ChangeSubscription) =>
    planOf(headCatalog, s.plan_id as PlanId)?.billable ?? true;
  const firstBillable = started.findIndex(billable);
  const inside = firstBillable > 0 ? started.slice(firstBillable) : started;
  const first = inside[0] as ChangeSubscription;
  const endSub = inside.at(-1) as ChangeSubscription;
  const firstRow = first === head ? row : await getVersionRow(db, first.catalog_version);
  if (!firstRow) throw new NotFoundError('The catalog is gone.', 'CATALOG_NOT_FOUND');
  const catalog = first === head ? headCatalog : (await loadCatalog(db, firstRow)).catalog;
  const days = daysBetween(period, zone, p.start_ms, p.end_ms);
  const dayOf = (ms: number) => Math.max(0, days.filter((d) => d.startMs <= ms).length - 1);
  const atEnd = history.find((s) => s.starts_at === p.end_ms && s.change_kind === 'auto_up');
  // A row on the plan the row before it was on (a catalog bump, a changed interval) is no plan change: the close
  // prorates nothing for it, and the new interval takes effect from the next advance.
  const moves = inside
    .slice(1)
    .filter((s, i) => s.plan_id !== (inside[i] as ChangeSubscription).plan_id);
  const changes: PlanChange[] = [
    ...moves.map<PlanChange>((s) =>
      s.change_kind === 'auto_up'
        ? { kind: 'auto_up', to: s.plan_id as PlanId }
        : { kind: 'upgrade', to: s.plan_id as PlanId, day: dayOf(s.starts_at) },
    ),
    ...(atEnd ? [{ kind: 'auto_up' as const, to: atEnd.plan_id as PlanId }] : []),
    ...(opts.autoUpTo ? [{ kind: 'auto_up' as const, to: opts.autoUpTo }] : []),
  ];
  const [usage, held, heldNext, overlayRow, open, next, overlayInput, passes] = await Promise.all([
    periodUsage(db, orgId, p.start_ms, p.end_ms),
    purchasesHeldAt(db, orgId, p.end_ms - 1),
    purchasesHeldAt(db, orgId, p.end_ms),
    activeOverlay(db, orgId),
    opts.credits === false
      ? Promise.resolve({ credits: [], remaining: new Map<string, number>() })
      : creditsOpenAt(db, orgId, p.end_ms, opts.held),
    usagePeriodStarting(db, orgId, p.end_ms),
    overlayRateInput(db, orgId, first),
    eventPassesEnding(db, orgId, p.start_ms, p.end_ms),
  ]);
  const nextPeriod = next
    ? { month: next.month, startMs: next.start_ms, endMs: next.end_ms }
    : followingPeriod(period, zone);
  const nextDays = daysBetween(nextPeriod, zone, nextPeriod.startMs, nextPeriod.endMs).length;
  const lines = (spans: typeof held): HeldAddonLine[] =>
    spans.map((a) => ({
      id: a.addon_id,
      quantity: a.quantity,
      ...(a.starts_at > p.start_ms && a.starts_at < p.end_ms
        ? { fromDay: dayOf(a.starts_at) }
        : {}),
    }));
  const openSub =
    history.find((s) => s.starts_at <= p.end_ms && (s.ends_at ?? Infinity) > p.end_ms) ?? endSub;
  const endPlan = (opts.autoUpTo ?? openSub.plan_id) as PlanId;
  const interval = overlayInput.interval ?? first.interval;
  // The period was advance-billed on its first row's interval; a set that changed it starts the next one fresh.
  const openInterval = overlayInput.interval ?? openSub.interval;
  const eventPasses = eventPassBuys(catalog, passes, [first.plan_id, ...changes.map((c) => c.to)]);
  // An annual term given up for monthly (a platform set) is credited for what is unused at the period end (S1 R10).
  const leaves =
    interval === 'year' && openInterval === 'month'
      ? annualTerm(first, { startMs: p.end_ms }, zone).daysLeft
      : 0;
  const closingTerm: AnnualTerm = {
    ...annualTerm(first, { startMs: p.start_ms }, zone),
    ...(leaves ? { leaves } : {}),
  };
  const closing: RateInput = {
    catalog,
    plan: first.plan_id as PlanId,
    interval,
    ...overlayInput,
    days: days.length,
    usage,
    addons: lines(held),
    ...(changes.length ? { changes } : {}),
    ...(eventPasses.length ? { eventPasses } : {}),
    ...(open.credits.length ? { credits: open.credits } : {}),
    at: p.end_ms,
    ...(interval === 'year' ? { term: closingTerm } : {}),
  };
  const opening: RateInput = {
    catalog: catalog as Catalog,
    plan: endPlan,
    interval: openInterval,
    ...overlayInput,
    days: nextDays,
    usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    addons: heldNext.map((a) => ({ id: a.addon_id, quantity: a.quantity })),
    at: p.end_ms,
    ...(openInterval === 'year'
      ? { term: openingTerm(openSub, p, openInterval !== interval) }
      : {}),
  };
  return {
    closing,
    opening,
    closingOverlayRevision: overlayRow ? 0 : null,
    openingOverlayRevision: overlayRow ? 0 : null,
    catalogVersion: first.catalog_version,
    endPlan,
    endSub: openSub,
    nextEndMs: nextPeriod.endMs,
    creditRemaining: open.remaining,
  };
}
