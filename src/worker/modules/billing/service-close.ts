import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import { autoUpCheck } from '../../../shared/billing/rate/auto-up.ts';
import {
  RATER_VERSION,
  type StatementAdjustment,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import { startOfDay } from '../../../shared/zoned.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { accountRow } from './repo-accounts.ts';
import { type AutoUpWrite, writeClose } from './repo-close.ts';
import {
  DEFER_MS,
  firstSubscriptionStart,
  lastPeriod,
  oldestOpen,
  orgState,
  previousPeriod,
  RETRY_MS,
  SETTLE_MS,
  STALL_MS,
  usagePeriodFrom,
  usagePeriodStarting,
  usageSettled,
} from './repo-period-due.ts';
import { deferPeriod, type PeriodRow, periodRow, seedPeriod } from './repo-periods.ts';
import { activeChangeSubscription, scheduledSubscription } from './repo-plan-change.ts';
import { lateAdjustments, rateInputs } from './service-statements.ts';
import { termEndOf } from './statement-input.ts';

export type CloseOutcome =
  | 'closed'
  | 'deferred'
  | 'seeded'
  | 'early'
  | 'skipped'
  | 'lost'
  | 'blocked';

const STALL_ATTEMPTS = STALL_MS / DEFER_MS;

/** Adds the org's next period from a usage period when the chain has none open. True when one was added. */
async function ensureOpen(ctx: ServiceContext, orgId: string): Promise<boolean> {
  const db = ctx.env.DB;
  // Only a billable org with a live subscription has a next period: after C7 nothing is left to seed (S1 L2).
  const [account, sub] = await Promise.all([
    accountRow(db, orgId),
    activeChangeSubscription(db, orgId),
  ]);
  if (account?.billable !== 1 || !sub) return false;
  const last = await lastPeriod(db, orgId);
  const from = last
    ? await usagePeriodStarting(db, orgId, last.end_ms)
    : await firstSubscriptionStart(db, orgId).then((at) =>
        at === null ? null : usagePeriodFrom(db, orgId, at),
      );
  if (!from) {
    if (last) ctx.log.warn('billing.period_missing', { orgId, code: 'USAGE_PERIOD_MISSING' });
    return false;
  }
  await seedPeriod(ctx, orgId, {
    startMs: from.start_ms,
    endMs: from.end_ms,
    month: from.month,
    timeZone: from.time_zone,
    dueAt: from.end_ms + SETTLE_MS,
    now: ctx.clock.now(),
  });
  return true;
}

async function defer(
  ctx: ServiceContext,
  orgId: string,
  p: PeriodRow,
  dueAt: number,
  code: string,
): Promise<void> {
  await deferPeriod(ctx, orgId, { startMs: p.start_ms, revision: p.revision, dueAt, code });
  if (code === 'USAGE_NOT_SETTLED' && p.attempts + 1 === STALL_ATTEMPTS)
    ctx.log.error('billing.close_stalled', { orgId, code: 'BILLING_CLOSE_STALLED' });
}

/**
 * Closes the org's oldest open period if it is due: settled usage, then one batch with the period, statement,
 * lines, an AutoUp change and the next period (S1 sections 2 and 3). A suspended org still closes. Safe to run twice:
 * the period compare-and-set lets one batch win.
 */
export async function closeOne(ctx: ServiceContext, orgId: string): Promise<CloseOutcome> {
  const db = ctx.env.DB;
  const org = await orgState(db, orgId);
  if (!org || org.status === 'deleted' || org.purged_at !== null) return 'skipped';
  let open = await oldestOpen(db, orgId);
  if (!open) {
    if (!(await ensureOpen(ctx, orgId))) return 'skipped';
    open = await oldestOpen(db, orgId);
    if (!open) return 'skipped';
  }
  const period = await periodRow(db, orgId, open.start_ms);
  if (period?.status !== 'open') return 'skipped';
  const now = ctx.clock.now();
  if (period.due_at > now) return 'early';
  const usage = await usagePeriodStarting(db, orgId, period.start_ms);
  if (!usage || !(await usageSettled(db, orgId, usage))) {
    await defer(ctx, orgId, period, now + DEFER_MS, 'USAGE_NOT_SETTLED');
    return 'deferred';
  }
  try {
    const prev = await previousPeriod(db, orgId, period.start_ms);
    const adjustments: StatementAdjustment[] = prev ? await lateAdjustments(ctx, orgId, prev) : [];
    let rating = await rateInputs(ctx, orgId, period, { adjustments });
    const check = autoUpCheck(rating.inputs.closing);
    let autoUp: AutoUpWrite | null = null;
    const from = await activeChangeSubscription(db, orgId);
    // An annual term that ends in the period renews: the next period opens a fresh one, and the row carries its end.
    const zone = period.time_zone;
    const renews =
      from?.interval === 'year' &&
      termEndOf(from, zone) > period.start_ms &&
      termEndOf(from, zone) <= period.end_ms &&
      !(await scheduledSubscription(db, orgId));
    const renewedEnd = startOfDay(holdEnd(period.end_ms, zone, 12), zone);
    if (from && check.fires && check.to) {
      rating = await rateInputs(ctx, orgId, period, { adjustments, autoUpTo: check.to });
      autoUp = {
        kind: 'auto_up',
        from,
        to: check.to,
        id: ctx.ids.id(),
        termEndsAt: from.interval === 'year' ? (renews ? renewedEnd : termEndOf(from, zone)) : null,
      };
    } else if (from && renews) {
      autoUp = {
        kind: 'renewal',
        from,
        to: from.plan_id as PlanId,
        id: ctx.ids.id(),
        termEndsAt: renewedEnd,
      };
    }
    const next = await usagePeriodStarting(db, orgId, period.end_ms);
    await writeClose(ctx, orgId, {
      period,
      autoUp,
      next: next
        ? {
            startMs: next.start_ms,
            endMs: next.end_ms,
            month: next.month,
            timeZone: next.time_zone,
            dueAt: next.end_ms + SETTLE_MS,
            now,
          }
        : null,
      statement: {
        id: ctx.ids.id(),
        kind: 'period',
        periodKey: period.month,
        reissue: 0,
        replacesId: null,
        periodStartMs: period.start_ms,
        periodEndMs: period.end_ms,
        timeZone: period.time_zone,
        zoneFallback: usage.utc_fallback === 1,
        catalogVersion: rating.inputs.catalogVersion,
        result: rating.result,
        ratingInputHash: rating.hash,
        raterVersion: RATER_VERSION,
        covers: rating.covers,
        now,
      },
    });
    ctx.log.info('billing.closed', { orgId, month: period.month });
    return 'closed';
  } catch (error) {
    if (statementTaken(error)) {
      // A statement already holds the month (D4): retrying cannot change that. Park the period and say why.
      ctx.log.error('billing.close_blocked', { orgId, code: 'BILLING_PERIOD_STATEMENT_TAKEN' });
      await defer(ctx, orgId, period, now + STALL_MS, 'BILLING_PERIOD_STATEMENT_TAKEN');
      return 'blocked';
    }
    if (lostRace(error)) {
      // A period still open was not closed by another job: the AutoUp subscription moved under the batch. Try again soon.
      const fresh = await periodRow(db, orgId, period.start_ms);
      if (fresh?.status === 'open') {
        ctx.log.info('billing.close_raced', { orgId, month: period.month });
        await defer(ctx, orgId, fresh, now + DEFER_MS, 'CLOSE_RACED');
        return 'deferred';
      }
      ctx.log.info('billing.close_lost', { orgId, month: period.month });
      return 'lost';
    }
    if (
      !(
        error instanceof RangeError ||
        error instanceof NotFoundError ||
        error instanceof ConflictError
      )
    )
      throw error;
    ctx.log.error('billing.close_failed', { orgId, code: 'BILLING_CLOSE_FAILED', error });
    await defer(ctx, orgId, period, now + RETRY_MS, 'RATE_FAILED');
    return 'deferred';
  }
}

/** Another job closed the period first: the compare-and-set found it changed, or its statement is there. */
const lostRace = (error: unknown): boolean =>
  (error instanceof AppError && error.code === 'STATEMENT_CONFLICT') ||
  classifyD1Error(error)?.kind === 'unique';

/** The D4 trigger refused the statement: the month already has a period or final statement. */
const statementTaken = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('BILLING_PERIOD_STATEMENT_TAKEN');
