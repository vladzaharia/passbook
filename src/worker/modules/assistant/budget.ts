import { AI_BUDGET_THRESHOLDS, type AssistantBudget } from '../../../shared/contracts/assistant.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { localDate, periodAt, periodOf } from '../usage/periods.ts';
import { hourlySpend, lastTurnedOff, monthCounts, topSpenders } from './repo-budget-view.ts';
import { claimThreshold, firedThresholds } from './repo-budget.ts';
import { platformMonthSums } from './repo-facts.ts';

const MICROS = 1_000_000;

/** The platform month the budget runs on (the platform time zone, as reservations use). */
export const platformMonthAt = (now: number) => periodAt(now, DEFAULT_TIME_ZONE).month;

/** Spend plus open reservations against the monthly budget. */
export async function budgetState(ctx: ServiceContext) {
  const month = platformMonthAt(ctx.clock.now());
  const [platform, sums] = await Promise.all([
    getPlatformSettings(ctx),
    platformMonthSums(ctx.env.DB, month),
  ]);
  const capMicros = platform['ai.monthlyBudgetUsd'] * MICROS;
  return {
    month,
    killed: !platform['ai.enabled'],
    spentMicros: sums.totalMicros,
    capMicros,
    percent: capMicros > 0 ? (sums.totalMicros * 100) / capMicros : 100,
    paused: sums.totalMicros >= capMicros,
  };
}

export async function budgetView(ctx: ServiceContext): Promise<AssistantBudget> {
  const s = await budgetState(ctx);
  const [top, hours, counts, off] = await Promise.all([
    topSpenders(ctx.env.DB, s.month, 10),
    hourlySpend(ctx.env.DB, s.month),
    monthCounts(ctx.env.DB, s.month),
    s.killed ? lastTurnedOff(ctx.env.DB) : null,
  ]);
  const period = periodOf(s.month, DEFAULT_TIME_ZONE);
  const byDay = new Map<string, number>();
  for (const h of hours) {
    if (h.hour * 3_600_000 < period.startMs || h.hour * 3_600_000 >= period.endMs) continue;
    const d = localDate(h.hour * 3_600_000, DEFAULT_TIME_ZONE);
    const day = `${s.month}-${String(d.d).padStart(2, '0')}`;
    byDay.set(day, (byDay.get(day) ?? 0) + h.micros);
  }
  const now = ctx.clock.now();
  const elapsed = Math.min(Math.max(now - period.startMs, 1), period.endMs - period.startMs);
  const forecastMicros = (s.spentMicros * (period.endMs - period.startMs)) / elapsed;
  return {
    month: s.month,
    spentUsd: s.spentMicros / MICROS,
    budgetUsd: s.capMicros / MICROS,
    thresholds: (await firedThresholds(ctx.env.DB, s.month)) as AssistantBudget['thresholds'],
    killed: s.killed,
    paused: s.paused,
    topOrgs: top.map((o) => ({
      orgId: o.orgId,
      name: o.name,
      credits: o.credits,
      usd: o.micros / MICROS,
    })),
    daily: [...byDay].map(([day, micros]) => ({ day, usd: micros / MICROS })),
    forecastUsd: Math.max(forecastMicros, s.spentMicros) / MICROS,
    runs: counts.runs,
    credits: counts.credits,
    turnedOff: off ? { by: off.by, at: off.at } : null,
  };
}

/** Minute hook `ai.budget`: each threshold fires once per platform month. */
export async function sweepAssistantBudget(ctx: ServiceContext): Promise<void> {
  const s = await budgetState(ctx);
  if (s.capMicros === 0 || s.spentMicros === 0) return;
  for (const threshold of AI_BUDGET_THRESHOLDS) {
    if (s.percent < threshold) continue;
    if (!(await claimThreshold(ctx.env.DB, s.month, threshold, ctx.clock.now()))) continue;
    const detail = { month: s.month, threshold, spentUsd: s.spentMicros / MICROS };
    await recordAudit(ctx, {
      actorType: 'system',
      action: 'platform.assistant.budget',
      targetType: 'platform',
      detail,
    });
    ctx.log.info('ai.budget.threshold', detail);
    await emailPlatformAdmins(
      ctx,
      `Assistant budget at ${threshold}%`,
      threshold === 100
        ? 'The assistant budget for this month is spent. New runs are paused until next month.'
        : `The assistant has used ${threshold}% of this month's budget.${threshold === 95 ? ' New runs now reserve only their expected cost.' : ''}`,
    );
  }
}
