import { all, first, run } from '../../platform/db.ts';
import type { RetentionKit } from '../retention/retention-test-fixtures.ts';
import { daysBetween, type Period, periodOf } from '../usage/periods.ts';
import { SETTLE_MS } from './repo-period-due.ts';

export const nextMonthOf = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Usage periods in `zone` for `months` consecutive months, each settled: covered to its end, every gauge day final. */
export async function seedUsage(
  rk: RetentionKit,
  orgId: string,
  zone: string,
  first_: string,
  count: number,
  perDay: { emails?: number; issued?: number; live?: number } = {},
): Promise<Period[]> {
  const db = rk.kit.env.DB;
  const periods: Period[] = [];
  let month = first_;
  for (let i = 0; i < count; i++) {
    periods.push(periodOf(month, zone));
    month = nextMonthOf(month);
  }
  for (const p of periods) {
    await run(
      db,
      `INSERT INTO usage_periods (org_id, start_ms, end_ms, month, time_zone, covered_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [orgId, p.startMs, p.endMs, p.month, zone, p.endMs, 0],
    );
    for (const d of daysBetween(p, zone, p.startMs, p.endMs)) {
      await run(
        db,
        'INSERT INTO usage_day_bounds (org_id, local_day, start_ms, end_ms) VALUES (?, ?, ?, ?)',
        [orgId, d.localDay, d.startMs, d.endMs],
      );
      await run(
        db,
        `INSERT INTO usage_gauge_daily (org_id, meter, local_day, value, final, computed_at) VALUES (?, 'live_passes', ?, ?, 1, 0)`,
        [orgId, d.localDay, perDay.live ?? 0],
      );
      for (const [meter, quantity] of [
        ['emails', perDay.emails ?? 0],
        ['passes_issued', perDay.issued ?? 0],
      ] as const)
        if (quantity)
          await run(
            db,
            'INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, ?, ?, ?)',
            [orgId, meter, d.localDay, quantity],
          );
    }
  }
  return periods;
}

export async function billableOrg(
  rk: RetentionKit,
  startsAt: number,
  interval: 'month' | 'year' = 'month',
  plan = 'starter',
): Promise<string> {
  const { orgId } = await rk.org(['org_admin']);
  const db = rk.kit.env.DB;
  await run(db, 'UPDATE billing_accounts SET billable = 1 WHERE org_id = ?', [orgId]);
  await run(db, 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db,
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, ?, ?, 'active', ?, 'new')`,
    [`close-sub-${orgId}`, orgId, plan, interval, startsAt],
  );
  return orgId;
}

/** The clock moves to the period's close time. */
export const dueAfter = (p: Period): number => p.endMs + SETTLE_MS;

export const statementsOf = (rk: RetentionKit, orgId: string) =>
  all<{
    id: string;
    kind: string;
    period_key: string;
    status: string;
    revision: number;
    rating_input_hash: string;
  }>(
    rk.kit.env.DB,
    'SELECT id, kind, period_key, status, revision, rating_input_hash FROM billing_statements WHERE org_id = ? ORDER BY period_start_ms',
    [orgId],
  );

export const linesOf = (rk: RetentionKit, statementId: string) =>
  all<{
    kind: string;
    timing: string;
    plan_id: string | null;
    meter: string | null;
    amount_minor: number;
    source_id: string | null;
  }>(
    rk.kit.env.DB,
    `SELECT l.kind, l.timing, l.plan_id, l.meter, l.amount_minor, l.source_id FROM billing_statement_lines l
     JOIN billing_statements s ON s.id = l.statement_id AND s.revision = l.statement_revision
     WHERE l.statement_id = ? ORDER BY l.position`,
    [statementId],
  );

export const countOf = async (
  rk: RetentionKit,
  sql: string,
  params: (string | number)[],
): Promise<number> => (await first<{ n: number }>(rk.kit.env.DB, sql, params))?.n ?? 0;
