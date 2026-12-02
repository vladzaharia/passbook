import type { ServiceContext } from '../../platform/service-context.ts';
import { apiCallsSql, dayHorizon, recentDays, writeApiCalls } from './repo-gauge-soft.ts';

/** How long one Analytics Engine query may take; well inside the gauge lease. */
const QUERY_TIMEOUT_MS = 20_000;

/** Most days one run asks Analytics Engine about: one HTTP call each. */
export const API_DAYS_PER_RUN = 7;

/**
 * How far one run may take the gauge: with the API-call rollup on, the end of the oldest `API_DAYS_PER_RUN` open
 * days, so a day never turns final before its API calls are stored; else `now`.
 */
export async function gaugeUntil(
  ctx: ServiceContext,
  orgId: string,
  since: number,
  now: number,
): Promise<number> {
  if (!ctx.env.CF_ANALYTICS_TOKEN || !ctx.env.CF_ACCOUNT_ID) return now;
  const end = await dayHorizon(ctx.env.DB, orgId, since, now, API_DAYS_PER_RUN);
  return end === null ? now : Math.min(now, end);
}

/**
 * API calls per day through the Analytics Engine SQL API, only when `CF_ANALYTICS_TOKEN` and `CF_ACCOUNT_ID`
 * are set. A failed or timed-out query is logged and the day keeps its last value; a refused token stops the run.
 */
export async function rollupApiCalls(
  ctx: ServiceContext,
  orgId: string,
  since: number,
  now: number,
): Promise<void> {
  const { CF_ANALYTICS_TOKEN: token, CF_ACCOUNT_ID: account } = ctx.env;
  if (!token || !account) return;
  const days = await recentDays(ctx.env.DB, orgId, since, now, API_DAYS_PER_RUN);
  const counts: { localDay: string; quantity: number }[] = [];
  for (const day of days) {
    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: apiCallsSql(orgId, day.start_ms, Math.min(day.end_ms, now)),
          signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
        },
      );
      if (res.status === 401 || res.status === 403) {
        // A bad token fails every day alike: say so once and stop this run.
        ctx.log.error('usage.api_calls_unauthorized', {
          code: 'USAGE_API_CALLS_AUTH',
          orgId,
          status: res.status,
        });
        break;
      }
      if (!res.ok) throw new Error(`Analytics SQL ${res.status}`);
      const body = (await res.json()) as { data?: { n?: unknown }[] };
      const n = Number(body.data?.[0]?.n ?? 0);
      if (!Number.isFinite(n) || n < 0) throw new Error('Unexpected analytics SQL response');
      counts.push({ localDay: day.local_day, quantity: Math.round(n) });
    } catch (error) {
      ctx.log.error('usage.api_calls_failed', { code: 'USAGE_API_CALLS', orgId, error });
    }
  }
  if (counts.length > 0) await writeApiCalls(ctx.env.DB, orgId, counts);
}
