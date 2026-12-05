import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { addDays, localDate, startOfDay } from '../../../shared/zoned.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteMoneyRows, moneyFacts, moneyOrgsDue } from './repo-money-retention.ts';

const YEARS = 7;
const DAY = 86_400_000;
/** Seven years are at least this long; the exact end is worked out per org, in its zone. */
const MIN_RETENTION_MS = YEARS * 365 * DAY;
const PER_DAY = 50;

/** `purged_at` plus 7 calendar years, to the next local midnight in the zone (a 29 February lands on the 28th). */
export function retainUntil(purgedAt: number, timeZone: string): number {
  const day = localDate(purgedAt, timeZone);
  const year = Number(day.slice(0, 4)) + YEARS;
  const monthDay = day.slice(5);
  const sameDay =
    monthDay === '02-29' && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))
      ? '02-28'
      : monthDay;
  return startOfDay(addDays(`${year}-${sameDay}`, 1), timeZone);
}

/** Daily hook, one query: the purged orgs that may have passed their seven years. */
export async function dailyMoneyRetention(ctx: ServiceContext): Promise<void> {
  const due = await moneyOrgsDue(ctx.env.DB, ctx.clock.now() - MIN_RETENTION_MS, PER_DAY);
  for (const org of due)
    await ctx.env.JOBS.send({ kind: 'billing.money_retention', orgId: org.id });
}

/** `billing.money_retention`: deletes an org's statements, lines and credits once its seven years are over. */
export async function handleMoneyRetention(
  job: JobOf<'billing.money_retention'>,
  ctx: ServiceContext,
): Promise<void> {
  const facts = await moneyFacts(ctx.env.DB, job.orgId);
  if (!facts?.purged_at) return;
  if (ctx.clock.now() < retainUntil(facts.purged_at, facts.time_zone ?? DEFAULT_TIME_ZONE)) return;
  try {
    await deleteMoneyRows(ctx, job.orgId);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'ORG_ACCESS_CHANGED') throw error;
    ctx.log.warn('billing.money_retention_held', { orgId: job.orgId, code: error.code });
    return;
  }
  ctx.log.info('billing.money_retention_deleted', { orgId: job.orgId });
}
