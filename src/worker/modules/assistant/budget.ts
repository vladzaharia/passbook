import { AI_BUDGET_THRESHOLDS, type AssistantBudget } from '../../../shared/contracts/assistant.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { periodAt } from '../usage/periods.ts';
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
  return {
    month: s.month,
    spentUsd: s.spentMicros / MICROS,
    budgetUsd: s.capMicros / MICROS,
    thresholds: (await firedThresholds(ctx.env.DB, s.month)) as AssistantBudget['thresholds'],
    killed: s.killed,
    paused: s.paused,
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
