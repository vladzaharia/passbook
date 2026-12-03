import { countQueries } from '../../jobs/query-counter.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { sendOverageAlerts } from './overage-alerts.ts';
import { capReached } from './overage-percent.ts';
import { type RatedMonth, rateCurrentMonth } from './overage-rate.ts';
import { projectOrg } from './projection.ts';
import {
  dueForOverage,
  markOverage,
  type OverageFigures,
  type OverageRow,
  overageRow,
  writeFigures,
} from './repo-overage.ts';

export interface PrePauseInput {
  orgId: string;
  extrasMinor: number;
  capMinor: number;
  periodStart: number;
}

/**
 * C14 seam: runs inline in the hourly recompute only, before the pause is written, for an org at its cap that is not
 * yet paused (never from a GET or a PUT). A hook that
 * moves the org to another plan (AutoUp, which goes first) returns true and the month is rated again once.
 */
export type PrePauseHook = (ctx: ServiceContext, input: PrePauseInput) => Promise<boolean>;
export const PRE_PAUSE_HOOKS: PrePauseHook[] = [];

export const HOUR_MS = 3_600_000;

async function ratedAfterHooks(
  ctx: ServiceContext,
  orgId: string,
  cap?: { capMinor: number | null },
  runHooks = false,
): Promise<RatedMonth | null> {
  let month = await rateCurrentMonth(ctx, orgId, cap);
  for (const hook of runHooks ? PRE_PAUSE_HOOKS : []) {
    if (!month) break;
    const { extrasMinor, capMinor } = month.result.evidence;
    if (!capReached(extrasMinor, capMinor) || capMinor === null) break;
    if (await hook(ctx, { orgId, extrasMinor, capMinor, periodStart: month.periodStart }))
      month = await rateCurrentMonth(ctx, orgId, cap);
  }
  return month;
}

/** The figures a recompute stores, with the plan they were rated on. Reads only; the caller decides who writes them. */
export async function rateOverage(
  ctx: ServiceContext,
  orgId: string,
  cap?: { capMinor: number | null },
  runHooks = false,
): Promise<{ figures: OverageFigures; planId: string } | null> {
  const month = await ratedAfterHooks(ctx, orgId, cap, runHooks);
  if (!month) return null;
  const { extrasMinor, capMinor } = month.result.evidence;
  return {
    planId: month.planId,
    figures: {
      periodStart: month.periodStart,
      periodEnd: month.periodEnd,
      extrasMinor: Math.min(extrasMinor, capMinor ?? extrasMinor),
      effectiveCapMinor: capMinor,
      paused: capReached(extrasMinor, capMinor),
    },
  };
}

/**
 * The hourly job: recomputes one org's overage from its rated month, stores the figures, writes or lifts the pause
 * through the projection, and sends the alerts it has newly crossed. Returns the stored row, or null when there is
 * nothing to rate.
 */
export async function computeOverage(
  ctx: ServiceContext,
  orgId: string,
): Promise<OverageRow | null> {
  const now = ctx.clock.now();
  const prev = await overageRow(ctx.env.DB, orgId);
  const rated = await rateOverage(ctx, orgId, undefined, prev?.paused !== 1);
  if (!rated) {
    await markOverage(ctx, orgId, now);
    return null;
  }
  await writeFigures(ctx, orgId, rated.figures, now);
  if ((prev?.paused === 1) !== rated.figures.paused) await projectOrg(ctx, orgId);
  const row = await overageRow(ctx.env.DB, orgId);
  if (row) await sendOverageAlerts(ctx, row, rated.planId);
  return row;
}

/** Orgs one tick may recompute, and the queries it may start: the other minute hooks share D1's 1,000. */
const SLICE = 5;
const QUERY_CAP = 300;

/** Minute hook `billing.overage`: the orgs whose figures are over an hour old, a slice a minute. */
export async function overageTick(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const counted: ServiceContext = { ...ctx, env: counter.env };
  const now = ctx.clock.now();
  for (const { org_id: orgId } of await dueForOverage(counter.env.DB, now - HOUR_MS, SLICE)) {
    if (counter.count() >= QUERY_CAP) {
      ctx.log.warn('billing.overage_budget', { code: 'BILLING_OVERAGE_BUDGET' });
      return;
    }
    try {
      await computeOverage(counted, orgId);
    } catch (error) {
      ctx.log.error('billing.overage_failed', { orgId, code: 'BILLING_OVERAGE_FAILED', error });
      await markOverage(ctx, orgId, now).catch((e) =>
        ctx.log.error('billing.overage_failed', {
          orgId,
          code: 'BILLING_OVERAGE_FAILED',
          error: e,
        }),
      );
    }
  }
}
