import { ratingInputHash } from '../../../shared/billing/canonical.ts';
import { prorate, sumMinor } from '../../../shared/billing/rate/money.ts';
import { rateMonth, withCredits } from '../../../shared/billing/rate/rate-month.ts';
import {
  RATER_VERSION,
  type StatementResult,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { RateInput, RateLine, RateResult } from '../../../shared/billing/rate/types.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import type {
  StatementKind,
  StatementLineDto,
} from '../../../shared/contracts/billing-statements.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { daysBetween, periodAt } from '../usage/periods.ts';
import { annualTerm } from './plan-change-input.ts';
import { catalogPlan } from './repo-accounts.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { subscriptionHistory } from './repo-statement-input.ts';
import type { NewStatement } from './repo-statement-write.ts';
import type { Buy, PurchaseContext } from './service-addons.ts';

/** A statement for one purchase or one event pass, billed when it is bought (S1 D7). */
export interface OneOffInput {
  orgId: string;
  source: { kind: 'purchase' | 'event_pass' | 'plan'; id: string };
  /** The fees the purchase adds: advance fees, at their full amount. */
  lines: readonly RateLine[];
  /** What the customer accepted. The lines must add up to it. */
  acceptedTotalMinor: number;
  /** The month as rated at purchase; it carries the evidence and the hash. */
  input: RateInput;
  /** The purchase's span: from now to the end of its period, or the event's own. */
  span: readonly [number, number];
  zone: string;
  catalogVersion: number;
  /** A platform grant supplies no `org_id` of its own: the statement names it. */
  platform?: boolean;
}

export interface PreparedOneOff {
  statement: NewStatement;
  /** Hands out the ids of the lines, in the order the statement writes them. */
  newId: () => string;
  /** The line a purchase of `addonId` is billed on, for `billing_purchases.statement_line_id`. */
  lineIdFor: (match: (l: RateLine) => boolean) => string | null;
}

/**
 * Builds a one-off statement to be written in the caller's own batch (the purchase or event pass), so it carries
 * that batch's idempotency. A total that is not the accepted one throws `ONE_OFF_MISMATCH` and writes nothing.
 */
export async function prepareOneOff(ctx: ServiceContext, o: OneOffInput): Promise<PreparedOneOff> {
  const total = sumMinor([...o.lines]);
  if (total !== o.acceptedTotalMinor)
    throw new ConflictError('The price changed. Review the new total.', 'ONE_OFF_MISMATCH');
  const now = ctx.clock.now();
  const result: StatementResult = {
    lines: [...o.lines],
    subtotalMinor: total,
    creditsMinor: 0,
    total,
    evidence: rateMonth(o.input).evidence,
  };
  const ids = o.lines.map(() => ctx.ids.id());
  let next = 0;
  const statement: NewStatement = {
    id: ctx.ids.id(),
    kind: 'one_off' satisfies StatementKind,
    periodKey: `${o.source.kind}:${o.source.id}`,
    reissue: 0,
    replacesId: null,
    periodStartMs: o.span[0],
    periodEndMs: o.span[1],
    timeZone: o.zone,
    zoneFallback: false,
    catalogVersion: o.catalogVersion,
    result,
    ratingInputHash: await ratingInputHash({
      closing: o.input,
      opening: o.input,
      closingOverlayRevision: o.input.overlay ? 0 : null,
      openingOverlayRevision: o.input.overlay ? 0 : null,
    }),
    raterVersion: RATER_VERSION,
    covers: { arrears: o.span, advance: o.span },
    now,
    ...(o.platform ? { orgId: o.orgId } : {}),
  };
  return {
    statement,
    newId: () => ids[next++] ?? ctx.ids.id(),
    lineIdFor: (match) => {
      const i = o.lines.findIndex(match);
      return i < 0 ? null : (ids[i] ?? null);
    },
  };
}

/** The advance fees of an add-on purchase, from the preview's lines for the add-ons bought. Null when none is billed. */
export async function purchaseOneOff(
  ctx: ServiceContext,
  p: PurchaseContext,
  buys: readonly Buy[],
  purchaseId: string,
  previewLines: readonly RateLine[],
  acceptedDeltaMinor: number,
): Promise<PreparedOneOff | null> {
  const ids = new Set(buys.map((b) => b.addonId));
  // The add-on lines that bill in advance: included and mapped lines of the same add-on are arrears.
  const lines = previewLines.filter(
    (l) => l.timing === 'advance' && l.addonId !== undefined && ids.has(l.addonId),
  );
  if (!lines.length) return null;
  return prepareOneOff(ctx, {
    orgId: p.orgId,
    source: { kind: 'purchase', id: purchaseId },
    lines,
    acceptedTotalMinor: acceptedDeltaMinor,
    input: p.input,
    span: [p.now, p.periodEnd],
    zone: p.zone,
    catalogVersion: p.sub.catalog_version,
  });
}

/** What the month's earlier live finals billed, and where the last one ended: the next final starts there (S1 M2). */
export interface PriorFinals {
  /** The reissue the next final takes: past every final of the month, void ones too. */
  nextReissue: number;
  /** Where the last live final ended; null when none is live. */
  endMs: number | null;
  /** The lines the live finals carry. */
  lines: readonly StatementLineDto[];
}

const lineKey = (l: {
  kind: string;
  plan?: string | null;
  planId?: string | null;
  to?: string | null;
  toPlanId?: string | null;
  addonId?: string | null;
  meter?: string | null;
  size?: string | null;
  sizeId?: string | null;
}): string =>
  [
    l.kind,
    l.plan ?? l.planId ?? '',
    l.to ?? l.toPlanId ?? '',
    l.addonId ?? '',
    l.meter ?? '',
    l.size ?? l.sizeId ?? '',
  ].join('|');

/** The lines of a final less what the earlier finals billed for the same plan, add-on or meter. Credits are left to the caller. */
function lessBilled(lines: readonly RateLine[], prior: readonly StatementLineDto[]): RateLine[] {
  const billed = new Map<string, number>();
  for (const l of prior)
    if (l.kind !== 'credit' && l.kind !== 'credit_carry')
      billed.set(lineKey(l), (billed.get(lineKey(l)) ?? 0) + l.amountMinor);
  const out: RateLine[] = [];
  for (const l of lines) {
    if (l.kind === 'credit' || l.kind === 'credit_carry') continue;
    const k = lineKey(l);
    const took = billed.get(k) ?? 0;
    billed.delete(k);
    const amountMinor = l.amountMinor - took;
    if (amountMinor === 0) continue;
    const { quantity: _quantity, ...rest } = l;
    out.push(took ? { ...rest, amountMinor } : l);
  }
  return out;
}

/** True when a subscription other than the replaced one ran on a billable plan in the period before `now`. */
async function billableEarlierIn(
  db: D1Database,
  orgId: string,
  period: { startMs: number; endMs: number },
  now: number,
  replacesId: string,
): Promise<boolean> {
  const earlier = (await subscriptionHistory(db, orgId, period.startMs, period.endMs)).filter(
    (s) => s.id !== replacesId && s.starts_at < now && s.status !== 'scheduled',
  );
  for (const s of earlier)
    if (((await catalogPlan(db, s.catalog_version, s.plan_id))?.billable ?? 1) === 1) return true;
  return false;
}

/**
 * The first advance of a plan the org starts now (S1 D7): the plan's advance fees for the rest of the period it
 * starts in (a monthly fee from the local start day), billed at once as a one-off. The first close then bills that month's arrears and the next month's advance only.
 * Null for a plan with no advance fee, and for a period in which an earlier subscription was billable: the close
 * prorates every move from that one on, so a return from a non-billable plan is not billed twice (S1 R6).
 * A platform admin sets the plan, so the statement names the org.
 */
export async function planStartOneOff(
  ctx: ServiceContext,
  o: {
    orgId: string;
    subscriptionId: string;
    /** The subscription this plan replaces. */
    replacesId: string;
    plan: PlanId;
    interval: 'month' | 'year';
    catalogVersion: number;
  },
): Promise<PreparedOneOff | null> {
  const now = ctx.clock.now();
  const row = await getVersionRow(ctx.env.DB, o.catalogVersion);
  if (!row) return null;
  const { catalog } = await loadCatalog(ctx.env.DB, row);
  // A quoted plan is billed through its overlay, which the platform team writes.
  if (!planOf(catalog, o.plan) || planOf(catalog, o.plan)?.quoted) return null;
  const zone = resolveOrgTimeZone((await getOrgSettings(ctx, o.orgId))['org.timeZone']);
  const period = periodAt(now, zone);
  if (await billableEarlierIn(ctx.env.DB, o.orgId, period, now, o.replacesId)) return null;
  const input: RateInput = {
    catalog,
    plan: o.plan,
    interval: o.interval,
    days: daysBetween(period, zone, period.startMs, period.endMs).length,
    usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    at: now,
    ...(o.interval === 'year'
      ? { term: annualTerm({ starts_at: now, term_ends_at: null }, period, zone) }
      : {}),
  };
  // A monthly fee runs from the local start day to the period end, counted as a plan change counts days. An annual
  // term starts now and runs its own length, so its fee is not cut to the month.
  const local = daysBetween(period, zone, period.startMs, period.endMs);
  const left = local.length - Math.max(0, local.filter((d) => d.startMs <= now).length - 1);
  const lines = rateMonth(input)
    .lines.filter((l) => l.timing === 'advance')
    .map((l) =>
      o.interval === 'month'
        ? { ...l, amountMinor: prorate(l.amountMinor, left, local.length) }
        : l,
    );
  if (sumMinor(lines) <= 0) return null;
  return prepareOneOff(ctx, {
    orgId: o.orgId,
    source: { kind: 'plan', id: o.subscriptionId },
    lines,
    acceptedTotalMinor: sumMinor(lines),
    input,
    span: [now, period.endMs],
    zone,
    catalogVersion: o.catalogVersion,
    platform: true,
  });
}

/**
 * C7's final statement: the arrears of the period it closes, as the rater bills them (D4). The advance fees of
 * the period were billed at its start, so the statement carries none. It is written beside the period close.
 * The period is the stored open one (D1). A second final in a month starts where the last ended and bills only what
 * the earlier finals did not; the earlier ones stay live.
 */
export async function finalStatement(
  ctx: ServiceContext,
  c: {
    orgId: string;
    zone: string;
    now: number;
    period: { startMs: number; endMs: number; month: string };
    input: RateInput;
  },
  final: RateResult,
  catalogVersion: number,
  platform: boolean,
  prior: PriorFinals,
): Promise<NewStatement> {
  const start = Math.min(
    Math.max(prior.endMs ?? c.period.startMs, c.period.startMs),
    c.period.endMs,
  );
  const end = Math.min(Math.max(c.now, start), c.period.endMs);
  const span = [start, end] as const;
  const rated =
    prior.endMs === null
      ? final
      : withCredits(c.input, lessBilled(final.lines, prior.lines), final.evidence);
  const credits = sumMinor(rated.lines.filter((l) => l.kind === 'credit'));
  return {
    id: ctx.ids.id(),
    kind: 'final' satisfies StatementKind,
    periodKey: c.period.month,
    reissue: prior.nextReissue,
    replacesId: null,
    periodStartMs: span[0],
    periodEndMs: span[1],
    timeZone: c.zone,
    zoneFallback: false,
    catalogVersion,
    result: {
      lines: rated.lines,
      subtotalMinor: rated.total - credits,
      creditsMinor: credits,
      total: rated.total,
      evidence: rated.evidence,
    },
    ratingInputHash: await ratingInputHash({
      closing: c.input,
      opening: c.input,
      closingOverlayRevision: c.input.overlay ? 0 : null,
      openingOverlayRevision: c.input.overlay ? 0 : null,
    }),
    raterVersion: RATER_VERSION,
    covers: { arrears: span, advance: [span[1], span[1]] },
    now: c.now,
    ...(platform ? { orgId: c.orgId } : {}),
  };
}
