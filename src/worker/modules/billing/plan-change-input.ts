import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import type { AnnualTerm, HeldAddonLine, RateInput } from '../../../shared/billing/rate/types.ts';
import type { Catalog, PlanId } from '../../../shared/catalog/types.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { addDays, localDate as isoDate, startOfDay } from '../../../shared/zoned.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type OrgUsage, orgUsage } from '../orgs/repo-usage.ts';
import { getOrgSettings } from '../settings/service.ts';
import { daysBetween, type Period, periodAt } from '../usage/periods.ts';
import { overlayRateInput } from './rate-overlay.ts';
import {
  type AccountRow,
  accountRow,
  type PurchaseRow,
  standingPurchases,
} from './repo-accounts.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import {
  activeChangeSubscription,
  type ChangeSubscription,
  ratedUsage,
} from './repo-plan-change.ts';
import { managedHold } from './repo-plan-change-managed.ts';

export interface ChangeContext {
  orgId: string;
  zone: string;
  now: number;
  period: Period;
  /** Local day of `now` in the period, 0-based. */
  day: number;
  account: AccountRow;
  sub: ChangeSubscription;
  /** Active purchases only. */
  held: PurchaseRow[];
  catalog: Catalog;
  planValues: Record<string, Record<string, unknown>>;
  counts: OrgUsage;
  input: RateInput;
}

const notFound = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');

const dayDiff = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The annual term as the rater wants it: local days from the term's start to its end, and what is left. */
export function annualTerm(
  sub: Pick<ChangeSubscription, 'starts_at' | 'term_ends_at'>,
  period: Pick<Period, 'startMs'>,
  zone: string,
): AnnualTerm {
  const endMs = sub.term_ends_at ?? startOfDay(holdEnd(sub.starts_at, zone, 12), zone);
  const end = isoDate(endMs, zone);
  // A term is the 12 months ending at its end: a carried or stubbed row keeps the whole term's length.
  const start =
    sub.term_ends_at === null ? isoDate(sub.starts_at, zone) : holdEnd(endMs, zone, -12);
  const days = Math.max(1, dayDiff(start, end));
  const left = Math.min(days, Math.max(0, dayDiff(isoDate(period.startMs, zone), end)));
  return { starts: sub.starts_at >= period.startMs, days, daysLeft: left };
}

/** Everything a change, an undo or a close reads: the subscription, holdings, catalog, counts and the rated month. */
export async function loadChangeContext(
  ctx: ServiceContext,
  orgId: string,
): Promise<ChangeContext> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const [account, sub, purchases, settings, usageCounts, managed] = await Promise.all([
    accountRow(db, orgId),
    activeChangeSubscription(db, orgId),
    standingPurchases(db, orgId),
    getOrgSettings(ctx, orgId),
    orgUsage(db, orgId, now),
    managedHold(db, orgId),
  ]);
  // A downgrade counts what the org still needs of managed IDs, not every row ever made.
  const counts: OrgUsage = { ...usageCounts, 'identity.managed': managed.need };
  if (!account || !sub) throw notFound();
  const row = await getVersionRow(db, sub.catalog_version);
  if (!row) throw new NotFoundError('The catalog is gone.', 'CATALOG_NOT_FOUND');
  const [{ catalog, planValues }, usage] = await Promise.all([
    loadCatalog(db, row),
    ratedUsage(db, orgId, periodAt(now, resolveOrgTimeZone(settings['org.timeZone'])).month),
  ]);
  const zone = resolveOrgTimeZone(settings['org.timeZone']);
  const period = periodAt(now, zone);
  const local = daysBetween(period, zone, period.startMs, period.endMs);
  const day = Math.max(0, local.filter((d) => d.startMs <= now).length - 1);
  const held = purchases.filter((p) => p.status === 'active');
  const lines: HeldAddonLine[] = held.map((p) => ({
    id: p.addon_id,
    quantity: p.quantity,
    ...(p.starts_at >= period.startMs
      ? { fromDay: Math.max(0, local.filter((d) => d.startMs <= p.starts_at).length - 1) }
      : {}),
  }));
  const plan = sub.plan_id as PlanId;
  const input: RateInput = {
    catalog,
    plan,
    interval: sub.interval,
    days: local.length,
    usage,
    addons: lines,
    at: now,
    ...(sub.interval === 'year' ? { term: annualTerm(sub, period, zone) } : {}),
    ...(await overlayRateInput(db, orgId, sub)),
  };
  return { orgId, zone, now, period, day, account, sub, held, catalog, planValues, counts, input };
}

/** The first instant a downgrade can start: the next period, or the end of an annual term. */
export const nextChangeAt = (c: ChangeContext): number =>
  c.sub.interval === 'year' && c.sub.term_ends_at !== null && c.sub.term_ends_at > c.period.endMs
    ? c.sub.term_ends_at
    : c.period.endMs;

/** Local date of an instant, `YYYY-MM-DD`, in the org's zone. */
export const dayOf = (ms: number, zone: string): string => isoDate(ms, zone);

export const midnightAfter = (iso: string, days: number, zone: string): number =>
  startOfDay(addDays(iso, days), zone);
