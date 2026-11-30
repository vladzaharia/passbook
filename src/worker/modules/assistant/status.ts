import type { AssistantStatus } from '../../../shared/contracts/assistant.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import { CATALOG_V1 } from '../../../shared/catalog/v1.ts';
import { nextPlan } from '../../../shared/catalog/rules.ts';
import { AREA_AI } from '../../../shared/contracts/entitlements/area-ai.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings, getPlatformSettings } from '../settings/service.ts';
import { periodAt, validZone } from '../usage/periods.ts';
import { latestPeriod } from '../usage/repo-daily.ts';
import { usageForMonth } from '../usage/usage-daily.ts';
import { budgetState } from './budget.ts';
import { orgPreset } from './repo-facts.ts';

/** Whether the assistant may be offered to the org, and what the org has used this period. */
export async function assistantStatus(
  ctx: ServiceContext,
  orgId: string,
): Promise<AssistantStatus> {
  const now = ctx.clock.now();
  const [platform, org, entitlements, stored] = await Promise.all([
    getPlatformSettings(ctx),
    getOrgSettings(ctx, orgId),
    entitlementsOf(ctx, orgId),
    latestPeriod(ctx.env.DB, orgId),
  ]);
  const current = stored && stored.start_ms <= now && now < stored.end_ms ? stored : null;
  const wanted = resolveOrgTimeZone(org['org.timeZone']);
  const timeZone = current?.time_zone ?? (validZone(wanted) ? wanted : 'America/Los_Angeles');
  const period = current
    ? { month: current.month, endMs: current.end_ms }
    : periodAt(now, timeZone);
  const budget = await budgetState(ctx);
  const reason = !ctx.env.ANTHROPIC_API_KEY
    ? 'no_key'
    : !platform['ai.enabled']
      ? 'platform_off'
      : budget.paused
        ? 'budget_paused'
        : !org['assistant.enabled']
          ? 'org_off'
          : null;
  const limit = typeof entitlements['ai.credits'] === 'number' ? entitlements['ai.credits'] : null;
  const [used, preset] = await Promise.all([
    usageForMonth(ctx, orgId, 'ai_credits', period.month),
    orgPreset(ctx.env.DB, orgId),
  ]);
  const next = preset ? nextPlan(CATALOG_V1, preset as PlanId) : null;
  const nextPlanOffer =
    next && (AREA_AI['ai.credits'].presets[next.id] as number | null) !== null
      ? (AREA_AI['ai.credits'].presets[next.id] as number) > (limit ?? 0)
        ? { id: next.id, name: next.name }
        : null
      : null;
  return {
    available: reason === null,
    reason,
    credits: { used, limit, resetsAt: period.endMs, timeZone },
    nextPlan: nextPlanOffer,
    paused: budget.paused,
    banner:
      limit !== null && used >= limit ? 'credits_out' : budget.percent >= 80 ? 'budget_low' : null,
  };
}
