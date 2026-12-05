import { jobGrant } from '../../platform/authority.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export interface PeriodRow {
  org_id: string;
  start_ms: number;
  end_ms: number;
  month: string;
  time_zone: string;
  status: 'open' | 'closed';
  revision: number;
  due_at: number;
  attempts: number;
  last_code: string | null;
  statement_id: string | null;
  closed_at: number | null;
}

export const PERIOD_COLUMNS =
  'org_id, start_ms, end_ms, month, time_zone, status, revision, due_at, attempts, last_code, statement_id, closed_at';

/** Open periods whose close is due, oldest first. */
export const duePeriods = (db: D1Database, now: number, limit: number) =>
  all<PeriodRow>(
    db,
    `SELECT ${PERIOD_COLUMNS} FROM billing_periods WHERE status = 'open' AND due_at <= ? ORDER BY due_at, org_id LIMIT ?`,
    [now, limit],
  );

export const periodRow = (db: D1Database, orgId: string, startMs: number) =>
  first<PeriodRow>(
    db,
    `SELECT ${PERIOD_COLUMNS} FROM billing_periods WHERE org_id = ? AND start_ms = ?`,
    [orgId, startMs],
  );

/** A usage period the org has, to copy: the bounds and zone are never recomputed (S1 D1). */
export interface UsagePeriodCopy {
  startMs: number;
  endMs: number;
  month: string;
  timeZone: string;
  dueAt: number;
  now: number;
}

/** Adds the period unless it is there: the seed and a close's next period both run it again after a retry. */
export function addPeriod(g: Grant, p: UsagePeriodCopy): void {
  g.upsert(
    'billing_periods',
    [
      'start_ms',
      'end_ms',
      'month',
      'time_zone',
      'status',
      'revision',
      'due_at',
      'attempts',
      'created_at',
    ],
    [p.startMs, p.endMs, p.month, p.timeZone, 'open', 0, p.dueAt, 0, p.now],
    { doNothing: true },
  );
}

/** Seeds an org's period outside a close. */
export async function seedPeriod(
  ctx: ServiceContext,
  orgId: string,
  p: UsagePeriodCopy,
): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables: ['billing_periods'],
    inactiveOk: true,
  });
  addPeriod(g, p);
  await g.commit();
}

export interface PeriodClose {
  startMs: number;
  /** The revision the close read; another close moved it if it no longer matches. */
  revision: number;
  statementId: string;
  now: number;
  /** Named only on a platform grant, which supplies no `org_id` of its own. */
  orgId?: string;
}

/**
 * Closes a period against the revision the close read. It must match one open row or the batch aborts, so the
 * statement written beside it lands with it or not at all.
 */
export function closePeriod(g: Grant, c: PeriodClose): void {
  g.update('billing_periods', {
    set: { status: 'closed', statement_id: c.statementId, closed_at: c.now },
    inc: ['revision'],
    where: {
      ...(c.orgId ? { org_id: c.orgId } : {}),
      start_ms: c.startMs,
      status: 'open',
      revision: c.revision,
    },
    require: 'one',
  });
}

export interface PeriodDefer {
  startMs: number;
  revision: number;
  /** When the close is tried again. */
  dueAt: number;
  code: string;
}

/** Postpones a close that cannot run yet (unsettled usage): counts the attempt and keeps the reason. */
export async function deferPeriod(
  ctx: ServiceContext,
  orgId: string,
  d: PeriodDefer,
): Promise<boolean> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables: ['billing_periods'],
    inactiveOk: true,
  });
  g.update('billing_periods', {
    set: { due_at: d.dueAt, last_code: d.code },
    inc: ['attempts', 'revision'],
    where: { start_ms: d.startMs, status: 'open', revision: d.revision },
    returning: ['start_ms'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}
