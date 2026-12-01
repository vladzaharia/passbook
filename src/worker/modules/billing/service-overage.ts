import type { z } from 'zod';
import type {
  BillingProjection,
  OverageCap,
  SetOverageCapSchema,
} from '../../../shared/contracts/billing-overage.ts';
import type { Actor } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { rateOverage } from './overage.ts';
import { percentOf } from './overage-percent.ts';
import { rateCurrentMonth } from './overage-rate.ts';
import { activeSubscription } from './repo-accounts.ts';
import {
  type OverageFigures,
  type OverageRow,
  overageRow,
  reachedThreshold,
  writeSettings,
} from './repo-overage.ts';

/** The stored row with freshly rated figures laid over it; the org's own cap and alert preference stay. */
function withFigures(
  row: OverageRow | null,
  orgId: string,
  f: OverageFigures,
  now: number,
): OverageRow {
  return {
    org_id: orgId,
    cap_minor: row?.cap_minor ?? null,
    alerts: row?.alerts ?? 1,
    period_start: f.periodStart,
    period_end: f.periodEnd,
    extras_minor: f.extrasMinor,
    effective_cap_minor: f.effectiveCapMinor,
    paused: f.paused ? 1 : 0,
    computed_at: row?.computed_at ?? 0,
    updated_at: row?.updated_at ?? now,
  };
}

async function capView(
  ctx: ServiceContext,
  orgId: string,
  row: OverageRow | null,
): Promise<OverageCap> {
  const sub = await activeSubscription(ctx.env.DB, orgId);
  const rated = row !== null && row.period_end > 0;
  return {
    capMinor: row?.cap_minor ?? null,
    effectiveCapMinor: rated ? (row?.effective_cap_minor ?? null) : null,
    alerts: row ? row.alerts === 1 : true,
    extrasMinor: rated ? (row?.extras_minor ?? 0) : 0,
    percent: rated ? percentOf(row?.extras_minor ?? 0, row?.effective_cap_minor ?? null) : 0,
    alertLevel: rated && row ? await reachedThreshold(ctx.env.DB, orgId, row.period_start) : 0,
    paused: rated && row?.paused === 1,
    planId: sub?.plan_id ?? null,
    periodStart: rated ? (row?.period_start ?? null) : null,
    periodEnd: rated ? (row?.period_end ?? null) : null,
  };
}

/** The stored figures; rated in memory, never written, when the hourly job has not reached the org yet. */
export async function readOverageCap(ctx: ServiceContext, orgId: string): Promise<OverageCap> {
  let row = await overageRow(ctx.env.DB, orgId);
  if (!row || row.computed_at === 0) {
    const rated = await rateOverage(ctx, orgId);
    if (rated) row = withFigures(row, orgId, rated.figures, ctx.clock.now());
  }
  return capView(ctx, orgId, row);
}

/**
 * Sets the custom cap and the alert preference with the month rated on the new cap, in one batch, so the answer
 * shows a raise or a lower at once. Alerts and the pause projection stay with the hourly job, which runs next.
 */
export async function setOverageCap(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  input: z.infer<typeof SetOverageCapSchema>,
): Promise<OverageCap> {
  const orgId = authority.orgId;
  const before = await overageRow(ctx.env.DB, orgId);
  const now = ctx.clock.now();
  const rated = await rateOverage(ctx, orgId, { capMinor: input.capMinor });
  await writeSettings(ctx, authority, input, rated?.figures ?? null, now, {
    ...auditActor(actor),
    orgId,
    action: 'org.billing_cap_set',
    targetType: 'org',
    targetId: orgId,
    detail: {
      capMinor: { from: before?.cap_minor ?? null, to: input.capMinor },
      alerts: { from: before ? before.alerts === 1 : true, to: input.alerts },
    },
  });
  const stored = await overageRow(ctx.env.DB, orgId);
  const row = stored && rated ? withFigures(stored, orgId, rated.figures, now) : stored;
  return capView(ctx, orgId, row);
}

/** The month so far, rated on the org's plan. */
export async function readBillingProjection(
  ctx: ServiceContext,
  orgId: string,
): Promise<BillingProjection> {
  const month = await rateCurrentMonth(ctx, orgId);
  if (!month)
    return {
      planId: null,
      periodStart: null,
      periodEnd: null,
      lines: [],
      totalMinor: 0,
      extrasMinor: 0,
      capMinor: null,
      percent: 0,
      paused: false,
    };
  const { extrasMinor, capMinor } = month.result.evidence;
  const row = await overageRow(ctx.env.DB, orgId);
  return {
    planId: month.planId,
    periodStart: month.periodStart,
    periodEnd: month.periodEnd,
    lines: month.result.lines.map((l) => ({
      kind: l.kind,
      amountMinor: l.amountMinor,
      ...(l.meter ? { meter: l.meter } : {}),
      ...(l.addonId ? { addonId: l.addonId } : {}),
      ...(l.quantity !== undefined ? { quantity: l.quantity } : {}),
    })),
    totalMinor: month.result.total,
    extrasMinor: capMinor === null ? extrasMinor : Math.min(extrasMinor, capMinor),
    capMinor,
    percent: Math.min(100, percentOf(extrasMinor, capMinor)),
    paused: row?.paused === 1,
  };
}
