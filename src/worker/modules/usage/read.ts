import type { Mode } from '../../../shared/contracts/common.ts';
import {
  USAGE_METERS,
  type Usage,
  type UsageDaily,
  type UsageMeterName,
} from '../../../shared/contracts/usage.ts';
import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { periodAt, validZone } from './periods.ts';
import type { PeriodRow } from './repo-daily.ts';
import {
  countedDays,
  type DayValue,
  gaugeDays,
  orgExists,
  periodAtNow,
  periodByMonth,
} from './repo-read.ts';

/**
 * The period to read, cut in the org's zone. A named month must have a period row (the zone it was cut in is
 * snapshotted there); without one, the period holding now, from the table or, before the minute hook has made
 * it, computed in the org's current zone.
 */
async function resolvePeriod(
  ctx: ServiceContext,
  orgId: string,
  month: string | undefined,
): Promise<PeriodRow> {
  const db = ctx.env.DB;
  if (!(await orgExists(db, orgId)))
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  if (month) {
    const row = await periodByMonth(db, orgId, month);
    if (!row) throw new NotFoundError('No usage for that period.', 'USAGE_PERIOD_NOT_FOUND');
    return row;
  }
  const now = ctx.clock.now();
  const current = await periodAtNow(db, orgId, now);
  if (current) return current;
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const zone = validZone(wanted) ? wanted : DEFAULT_TIME_ZONE;
  const p = periodAt(now, zone);
  return {
    org_id: orgId,
    start_ms: p.startMs,
    end_ms: p.endMs,
    month: p.month,
    time_zone: zone,
    utc_fallback: 0,
    covered_to: 0,
    recount_closed_at: null,
  };
}

const head = (p: PeriodRow) => ({
  period: p.month,
  startMs: p.start_ms,
  endMs: p.end_ms,
  timeZone: p.time_zone,
});

/** Meters are stored for Live only (AD4); Test has none, so a Test caller reads zeros. */
const daysOf = async (
  ctx: ServiceContext,
  orgId: string,
  meter: UsageMeterName,
  p: PeriodRow,
  mode: Mode,
): Promise<DayValue[]> => {
  const days =
    meter === 'live_passes'
      ? await gaugeDays(ctx.env.DB, orgId, p)
      : await countedDays(ctx.env.DB, orgId, meter, p);
  return mode === 'live' ? days : days.map((d) => ({ day: d.day, value: 0 }));
};

export async function readUsage(
  ctx: ServiceContext,
  orgId: string,
  month: string | undefined,
  mode: Mode,
): Promise<Usage> {
  const p = await resolvePeriod(ctx, orgId, month);
  const meters = await Promise.all(
    USAGE_METERS.map(async (meter) => {
      const values = (await daysOf(ctx, orgId, meter, p, mode)).map((d) => d.value);
      const peak = meter === 'live_passes';
      return {
        meter,
        kind: peak ? ('peak' as const) : ('total' as const),
        value: peak ? Math.max(0, ...values) : values.reduce((a, b) => a + b, 0),
      };
    }),
  );
  return { orgId, ...head(p), meters };
}

export async function readUsageDaily(
  ctx: ServiceContext,
  orgId: string,
  meter: UsageMeterName,
  month: string | undefined,
  mode: Mode,
): Promise<UsageDaily> {
  const p = await resolvePeriod(ctx, orgId, month);
  return { orgId, meter, ...head(p), days: await daysOf(ctx, orgId, meter, p, mode) };
}
