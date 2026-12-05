import type { StatementAdjustment } from '../../../shared/billing/rate/rate-statement.ts';
import type { Credit, RateUsage } from '../../../shared/billing/rate/types.ts';
import { EVENT_ATTENDEES_PREFIX } from '../../../shared/contracts/usage-event.ts';
import { all } from '../../platform/db.ts';
import type { ChangeSubscription } from './repo-plan-change.ts';

/** Subscriptions that touch `[startMs, endMs]`: the plan at the start, the changes inside, and an AutoUp at the end. */
export const subscriptionHistory = (
  db: D1Database,
  orgId: string,
  startMs: number,
  endMs: number,
) =>
  all<ChangeSubscription>(
    db,
    `SELECT id, catalog_version, plan_id, interval, status, starts_at, ends_at, change_kind, hold_until,
       term_ends_at, previous_id FROM billing_subscriptions
     WHERE org_id = ?1 AND status IN ('active', 'ended', 'scheduled') AND starts_at <= ?3
       AND (ends_at IS NULL OR ends_at > ?2) ORDER BY starts_at, id`,
    [orgId, startMs, endMs],
  );

export interface PurchaseSpan {
  addon_id: string;
  quantity: number;
  starts_at: number;
}

/** Add-ons held at the instant: started by then and not ended at or before it. */
export const purchasesHeldAt = (db: D1Database, orgId: string, atMs: number) =>
  all<PurchaseSpan>(
    db,
    `SELECT addon_id, quantity, starts_at FROM billing_purchases
     WHERE org_id = ? AND status IN ('active', 'scheduled', 'ended') AND starts_at <= ?
       AND (ends_at IS NULL OR ends_at > ?) ORDER BY starts_at, id`,
    [orgId, atMs, atMs],
  );

/** The local days of a period, from the usage day bounds. */
const DAYS = `SELECT local_day FROM usage_day_bounds WHERE org_id = ?1 AND start_ms >= ?2 AND start_ms < ?3`;

/** The period's rated meters, bounded by its own day bounds: the busiest gauge day, and the counted meters' sums. */
export async function periodUsage(
  db: D1Database,
  orgId: string,
  startMs: number,
  endMs: number,
): Promise<RateUsage> {
  const [gauge, counted] = await Promise.all([
    all<{ peak: number | null }>(
      db,
      `SELECT MAX(value) AS peak FROM usage_gauge_daily
       WHERE org_id = ?1 AND meter = 'live_passes' AND local_day IN (${DAYS})`,
      [orgId, startMs, endMs],
    ),
    all<{ meter: string; total: number }>(
      db,
      `SELECT meter, COALESCE(SUM(quantity), 0) AS total FROM usage_daily
       WHERE org_id = ?1 AND meter IN ('passes_issued', 'emails') AND local_day IN (${DAYS}) GROUP BY meter`,
      [orgId, startMs, endMs],
    ),
  ]);
  const by = new Map(counted.map((r) => [r.meter, r.total]));
  return {
    live_passes: gauge[0]?.peak ?? 0,
    passes_issued: by.get('passes_issued') ?? 0,
    emails: by.get('emails') ?? 0,
  } as RateUsage;
}

/** The event passes that end in the period, with the attendees their meter counted (C11); extras bill in the period the event ends. */
export const eventPassesEnding = (db: D1Database, orgId: string, startMs: number, endMs: number) =>
  all<{ size: string; attendees: number }>(
    db,
    `SELECT e.size, COALESCE((SELECT SUM(u.quantity) FROM usage_daily u
         WHERE u.org_id = e.org_id AND u.meter = ?1 || e.id), 0) AS attendees
     FROM event_passes e
     WHERE e.org_id = ?2 AND e.status IN ('active', 'ended') AND e.ends_at > ?3 AND e.ends_at <= ?4
     ORDER BY e.ends_at, e.id`,
    [EVENT_ATTENDEES_PREFIX, orgId, startMs, endMs],
  );

/** What a statement's applied credit rows hold, whatever revision carries them: the credit id and the amount reserved. */
export const creditsHeldBy = async (
  db: D1Database,
  orgId: string,
  statementId: string,
): Promise<Map<string, number>> =>
  new Map(
    (
      await all<{ id: string; held: number }>(
        db,
        `SELECT credit_id AS id, SUM(amount_minor) AS held FROM billing_credit_applications
         WHERE org_id = ? AND statement_id = ? AND state = 'applied' GROUP BY credit_id`,
        [orgId, statementId],
      )
    ).map((r) => [r.id, r.held]),
  );

/** The balance of each unrevoked credit among `ids`, as it stands now. */
export const creditsRemaining = async (
  db: D1Database,
  orgId: string,
  ids: readonly string[],
): Promise<Map<string, number>> =>
  ids.length === 0
    ? new Map()
    : new Map(
        (
          await all<{ id: string; remaining_minor: number }>(
            db,
            `SELECT id, remaining_minor FROM billing_credits
             WHERE org_id = ? AND revoked_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`,
            [orgId, ...ids],
          )
        ).map((r) => [r.id, r.remaining_minor]),
      );

export interface OpenCredits {
  credits: Credit[];
  /** What each credit has left in the table now, the amount a reservation compares and sets (M1). */
  remaining: Map<string, number>;
}

/**
 * Credits with something left that existed at the instant, oldest first (D10). `held` is what the statement being
 * re-rated already reserved: it counts as left (a credit spent to the last cent stays in), so the same credit
 * rates the same way, and a lower total can free it.
 */
export const creditsOpenAt = async (
  db: D1Database,
  orgId: string,
  atMs: number,
  held: ReadonlyMap<string, number> = new Map(),
): Promise<OpenCredits> => {
  const ids = [...held.keys()];
  const rows = await all<{
    id: string;
    remaining_minor: number;
    created_at: number;
    expires_at: number | null;
  }>(
    db,
    `SELECT id, remaining_minor, created_at, expires_at FROM billing_credits
     WHERE org_id = ? AND revoked_at IS NULL AND created_at <= ?
       AND (remaining_minor > 0${ids.length ? ` OR id IN (${ids.map(() => '?').join(', ')})` : ''})
     ORDER BY created_at, id`,
    [orgId, atMs, ...ids],
  );
  return {
    credits: rows.map((r) => ({
      id: r.id,
      amountMinor: r.remaining_minor + (held.get(r.id) ?? 0),
      createdAt: r.created_at,
      expiresAt: r.expires_at,
    })),
    remaining: new Map(rows.map((r) => [r.id, r.remaining_minor])),
  };
};

export interface StoredLine {
  kind: string;
  timing: 'advance' | 'arrears';
  plan_id: string | null;
  addon_id: string | null;
  meter: string | null;
  amount_minor: number;
}

/** A statement's current lines: the latest revision that has any (approving bumps the revision, not the lines). */
export const linesAtRevision = (db: D1Database, statementId: string) =>
  all<StoredLine>(
    db,
    `SELECT l.kind, l.timing, l.plan_id, l.addon_id, l.meter, l.amount_minor FROM billing_statement_lines l
     WHERE l.statement_id = ?1 AND l.statement_revision = (SELECT MAX(statement_revision)
       FROM billing_statement_lines WHERE statement_id = ?1) ORDER BY l.position`,
    [statementId],
  );

/** True when a live statement already carries an adjustment for `sourceId`. */
export const hasAdjustment = async (db: D1Database, orgId: string, sourceId: string) =>
  (
    await all<{ n: number }>(
      db,
      `SELECT 1 AS n FROM billing_statement_lines l
       JOIN billing_statements s ON s.id = l.statement_id
       WHERE s.org_id = ? AND s.status <> 'void' AND l.source_kind = 'statement' AND l.source_id = ?
         AND l.statement_revision = (SELECT MAX(statement_revision) FROM billing_statement_lines
           WHERE statement_id = l.statement_id) LIMIT 1`,
      [orgId, sourceId],
    )
  ).length > 0;

/** The adjustment lines a statement carries at a revision: a re-rate keeps them, they came from another statement's diff. */
export async function adjustmentsOf(
  db: D1Database,
  orgId: string,
  statementId: string,
  revision: number,
): Promise<StatementAdjustment[]> {
  const rows = await all<{
    amount_minor: number;
    plan_id: string | null;
    addon_id: string | null;
    meter: string | null;
    source_id: string;
    source_revision: number;
  }>(
    db,
    `SELECT amount_minor, plan_id, addon_id, meter, source_id, source_revision FROM billing_statement_lines
     WHERE org_id = ? AND statement_id = ? AND statement_revision = ? AND kind = 'adjustment' ORDER BY position`,
    [orgId, statementId, revision],
  );
  return rows.map((l) => ({
    amountMinor: l.amount_minor,
    ...(l.plan_id ? { plan: l.plan_id as StatementAdjustment['plan'] } : {}),
    ...(l.addon_id ? { addonId: l.addon_id } : {}),
    ...(l.meter ? { meter: l.meter as StatementAdjustment['meter'] } : {}),
    sourceId: l.source_id,
    sourceRevision: l.source_revision,
  }));
}
