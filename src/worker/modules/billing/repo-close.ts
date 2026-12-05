import type { PlanId } from '../../../shared/catalog/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { addPeriod, closePeriod, type PeriodRow, type UsagePeriodCopy } from './repo-periods.ts';
import type { ChangeSubscription } from './repo-plan-change.ts';
import { insertStatement, type NewStatement } from './repo-statement-write.ts';

/**
 * A subscription change the close writes: the subscription it ends and the one that follows at the period end.
 * An AutoUp moves the plan; a renewal keeps it and rolls the annual term, so the next renewal finds its date (S1).
 */
export interface AutoUpWrite {
  kind: 'auto_up' | 'renewal';
  from: ChangeSubscription;
  to: PlanId;
  id: string;
  termEndsAt: number | null;
}

export interface CloseWrite {
  period: PeriodRow;
  statement: NewStatement;
  next: UsagePeriodCopy | null;
  autoUp: AutoUpWrite | null;
}

/**
 * Closes a period in one batch: the period compare-and-set first (a lost race aborts everything), then the statement
 * and its lines, the AutoUp subscription change and the next period. All of it lands or none of it does (S1 D2).
 */
export async function writeClose(ctx: ServiceContext, orgId: string, c: CloseWrite): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables: [
      'billing_periods',
      'billing_statements',
      'billing_statement_lines',
      'billing_subscriptions',
      'billing_credits',
      'billing_credit_applications',
    ],
    inactiveOk: true,
    codes: { lineage: 'STATEMENT_CONFLICT' },
  });
  const { period, statement, autoUp } = c;
  closePeriod(g, {
    startMs: period.start_ms,
    revision: period.revision,
    statementId: statement.id,
    now: statement.now,
  });
  const closed = exists('billing_periods', {
    start_ms: period.start_ms,
    status: 'closed',
    statement_id: statement.id,
  });
  insertStatement(g, statement, () => ctx.ids.id(), [closed]);
  if (autoUp) {
    g.update('billing_subscriptions', {
      set: { status: 'ended', ends_at: period.end_ms },
      where: { id: autoUp.from.id, status: 'active' },
      require: 'one',
    });
    g.insertSelect(
      'billing_subscriptions',
      [
        'id',
        'catalog_version',
        'plan_id',
        'interval',
        'status',
        'starts_at',
        'term_ends_at',
        'change_kind',
        'previous_id',
      ],
      [
        autoUp.id,
        autoUp.from.catalog_version,
        autoUp.to,
        autoUp.from.interval,
        'active',
        period.end_ms,
        autoUp.termEndsAt,
        autoUp.kind,
        autoUp.from.id,
      ],
      { when: [closed] },
    );
  }
  if (c.next) addPeriod(g, c.next);
  await g.commit();
}
