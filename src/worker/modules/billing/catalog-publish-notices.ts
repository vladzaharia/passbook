import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { EntitlementValues } from '../../../shared/entitlement-impact.ts';
import { jobGrant } from '../../platform/authority.ts';
import { CATALOG_NOTICE_PURPOSE } from '../../platform/authority-restricted/billing-catalog.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { followingPeriod, localDate, localMidnight, periodAt } from '../usage/periods.ts';

export interface Reduction {
  key: string;
  /** The old value as JSON: the raise grant that holds it until the notice ends. */
  held: string;
}

const rankOf = (ranks: ReadonlyMap<string, number>, key: string, value: unknown) =>
  ranks.get(`${key}\u0000${JSON.stringify(value)}`) ?? -1;

/**
 * Keys a move takes below what the org had: a smaller limit, or a flag or level of a lower rank. An unlimited
 * (null) limit cannot be held by a raise grant, so a cut from unlimited has no notice; it is logged.
 */
export function reductions(
  ctx: ServiceContext,
  orgId: string,
  before: EntitlementValues,
  after: EntitlementValues,
  ranks: ReadonlyMap<string, number>,
): Reduction[] {
  const out: Reduction[] = [];
  for (const key of Object.keys(before) as EntitlementKey[]) {
    const was = before[key];
    const now = after[key];
    if (was === undefined || now === undefined || JSON.stringify(was) === JSON.stringify(now))
      continue;
    const ranked = [...ranks.keys()].some((k) => k.startsWith(`${key}\u0000`));
    if (ranked) {
      if (rankOf(ranks, key, was) > rankOf(ranks, key, now))
        out.push({ key, held: JSON.stringify(was) });
    } else if (typeof was === 'number' && (now === null || typeof now === 'number')) {
      if (now !== null && now < was) out.push({ key, held: JSON.stringify(was) });
    } else if (was === null && typeof now === 'number') {
      ctx.log.warn('catalog.notice_unlimited', { orgId, code: 'NOTICE_UNLIMITED', key });
    }
  }
  return out;
}

const YEAR_STEP = 20;

/**
 * When a notice ends: the first period start (calendar months, the org's zone) at or after `noticeDays` local days
 * from now; for an annual org its term end, rolled a year at a time when that is earlier. No subscription: the
 * notice days alone.
 */
export async function noticeEnd(
  ctx: ServiceContext,
  orgId: string,
  noticeDays: number,
): Promise<number> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const zone = await readOrgTimeZone(db, orgId);
  const { y, m, d } = localDate(now, zone);
  const until = Math.max(now, localMidnight(y, m, d + noticeDays, zone));
  const sub = await first<{ interval: string; starts_at: number; term_ends_at: number | null }>(
    db,
    "SELECT interval, starts_at, term_ends_at FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
    [orgId],
  );
  if (!sub) return until;
  if (sub.interval === 'year') {
    const at = (ms: number, years: number) => {
      const t = localDate(ms, zone);
      return localMidnight(t.y + years, t.m, t.d, zone);
    };
    const base = sub.term_ends_at ?? at(sub.starts_at, 1);
    for (let i = 0; i < YEAR_STEP; i++) {
      const end = at(base, i);
      if (end >= until) return end;
    }
    return until;
  }
  const p = periodAt(until, zone);
  return p.startMs >= until ? p.startMs : followingPeriod(p, zone).startMs;
}

/** One `catalog_notice` raise grant per reduced key, in the org's own scope. Returns how many were written. */
export async function writeNotices(
  ctx: ServiceContext,
  orgId: string,
  version: number,
  list: readonly Reduction[],
  expiresAt: number,
): Promise<number> {
  if (list.length === 0) return 0;
  const g = jobGrant(ctx, {
    purpose: CATALOG_NOTICE_PURPOSE,
    job: 'catalog-publish',
    orgId,
    tables: ['org_entitlement_grants'],
  });
  const now = ctx.clock.now();
  for (const r of list)
    g.upsert(
      'org_entitlement_grants',
      ['key', 'kind', 'value', 'source', 'source_id', 'expires_at', 'held', 'updated_at'],
      [r.key, 'raise', r.held, 'catalog_notice', `v${version}`, expiresAt, 0, now],
      { update: ['kind', 'value', 'expires_at', 'held', 'updated_at'] },
    );
  await g.commit();
  return list.length;
}
