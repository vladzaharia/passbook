import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { periodAt } from '../usage/periods.ts';
import { midnightAfter } from './plan-change-input.ts';
import { subscriptionHistory } from './repo-statement-input.ts';
import { termEndOf } from './statement-input.ts';

/**
 * When the annual term of a plan set ends (S1 R11). A term already paid this period carries on, so a move between
 * annual plans, or a monthly detour back to annual before the close, does not extend it. Otherwise the term ends
 * twelve months after this period's end, as the self-serve change has it: the one-off of a term that starts now
 * and the advance the next close bills both run to that boundary, so the renewal finds no gap and no overlap.
 */
export async function annualTermEnd(
  ctx: ServiceContext,
  orgId: string,
  now: number,
): Promise<number> {
  const zone = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const period = periodAt(now, zone);
  const rows = await subscriptionHistory(ctx.env.DB, orgId, period.startMs, now);
  const paid = rows
    .filter((r) => r.status !== 'scheduled' && r.starts_at <= now)
    .reverse()
    .find((r) => r.interval === 'year' && termEndOf(r, zone) > period.startMs);
  return paid ? termEndOf(paid, zone) : midnightAfter(holdEnd(period.endMs, zone, 12), 0, zone);
}
