import type {
  PlatformStatementDetailDto,
  PlatformStatementListDto,
} from '../../../shared/contracts/billing-statement-actions.ts';
import type { StatementStatus } from '../../../shared/contracts/billing-statements.ts';
import { all, first } from '../../platform/db.ts';
import { NOT_PERSONAL_ORG_SQL } from '../../platform/repo-own-personal.ts';
import { STATEMENT_COLUMNS, type StatementRow, statementDto } from './repo-statements.ts';

export interface StatementListQuery {
  status?: StatementStatus | undefined;
  kind?: StatementRow['kind'] | undefined;
  orgId?: string | undefined;
  /** An org-less API key lists no statement of a personal organization. */
  forKey?: boolean | undefined;
  after: { createdAt: number; id: string } | null;
  limit: number;
}

/** One page, newest first on a `created_at, id` keyset; asks for one row more than `limit`. */
export async function listStatementRows(
  db: D1Database,
  q: StatementListQuery,
): Promise<PlatformStatementListDto['items']> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.status) {
    where.push('status = ?');
    params.push(q.status);
  }
  if (q.kind) {
    where.push('kind = ?');
    params.push(q.kind);
  }
  if (q.orgId) {
    where.push('org_id = ?');
    params.push(q.orgId);
  }
  if (q.forKey) where.push(NOT_PERSONAL_ORG_SQL);
  if (q.after) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(q.after.createdAt, q.after.createdAt, q.after.id);
  }
  const rows = await all<StatementRow>(
    db,
    `SELECT ${STATEMENT_COLUMNS} FROM billing_statements${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, q.limit + 1],
  );
  return rows.map(statementDto);
}

/** The org a statement belongs to: the tenant of its idempotency scope and of its grant. */
export async function statementOrg(db: D1Database, statementId: string): Promise<string | null> {
  const row = await first<{ org_id: string }>(
    db,
    'SELECT org_id FROM billing_statements WHERE id = ?',
    [statementId],
  );
  return row?.org_id ?? null;
}

/** What the detail adds to a statement and its lines. */
export type StatementExtras = Pick<
  PlatformStatementDetailDto,
  'invoice' | 'payments' | 'creditApplications' | 'actions' | 'invoiceRef' | 'previousTotalMinor'
> & { providerId: string; replaced: boolean };

interface ActionRow {
  id: string;
  action: PlatformStatementDetailDto['actions'][number]['action'];
  from_status: string;
  to_status: string;
  from_revision: number;
  to_revision: number;
  total_minor: number;
  amount_minor: number | null;
  reason: string | null;
  note: string | null;
  source: 'admin' | 'webhook' | 'poll' | 'system';
  actor_kind: 'user' | 'api_key' | null;
  actor_id: string | null;
  created_at: number;
}

interface PaymentRow {
  id: string;
  kind: 'payment' | 'refund' | 'failure' | 'write_off';
  amount_minor: number;
  refunds_payment_id: string | null;
  occurred_on: string;
  occurred_at: number;
  reason: string | null;
  reference: string | null;
}

/** The previous period statement at `approved` or later, for the review's "against last month". */
const previousTotal = async (db: D1Database, row: StatementRow): Promise<number | null> => {
  if (row.kind !== 'period') return null;
  const prev = await first<{ total_minor: number }>(
    db,
    `SELECT total_minor FROM billing_statements
     WHERE org_id = ? AND kind = 'period' AND period_start_ms < ?
       AND status IN ('approved','issued','uncollectible','paid')
     ORDER BY period_start_ms DESC, reissue DESC LIMIT 1`,
    [row.org_id, row.period_start_ms],
  );
  return prev?.total_minor ?? null;
};

export async function statementExtras(db: D1Database, row: StatementRow): Promise<StatementExtras> {
  const [invoice, payments, apps, actions, ref, account, previousTotalMinor, replacedBy] =
    await Promise.all([
      first<{ number: string; due_on: string; due_at: number }>(
        db,
        'SELECT number, due_on, due_at FROM billing_invoices WHERE org_id = ? AND statement_id = ?',
        [row.org_id, row.id],
      ),
      all<PaymentRow>(
        db,
        `SELECT id, kind, amount_minor, refunds_payment_id, occurred_on, occurred_at, reason, reference
       FROM billing_payments WHERE org_id = ? AND statement_id = ? ORDER BY occurred_at, id`,
        [row.org_id, row.id],
      ),
      all<{ credit_id: string; amount_minor: number; state: 'applied' | 'reversed' }>(
        db,
        `SELECT credit_id, amount_minor, state FROM billing_credit_applications
       WHERE org_id = ? AND statement_id = ? AND state = 'applied' ORDER BY applied_at, id`,
        [row.org_id, row.id],
      ),
      all<ActionRow>(
        db,
        `SELECT id, action, from_status, to_status, from_revision, to_revision, total_minor, amount_minor, reason,
         note, source, actor_kind, actor_id, created_at FROM billing_statement_actions
       WHERE org_id = ? AND statement_id = ? ORDER BY created_at DESC, to_revision DESC, id DESC`,
        [row.org_id, row.id],
      ),
      first<{ remote_status: string; status_rank: number }>(
        db,
        `SELECT r.remote_status, r.status_rank FROM billing_provider_refs r
       JOIN billing_accounts a ON a.org_id = ?1 AND a.provider = r.provider
       WHERE r.entity = 'invoice' AND r.local_id = ?2 AND r.org_id = ?1`,
        [row.org_id, row.id],
      ),
      first<{ provider: string }>(db, 'SELECT provider FROM billing_accounts WHERE org_id = ?', [
        row.org_id,
      ]),
      previousTotal(db, row),
      first<{ n: number }>(
        db,
        'SELECT 1 AS n FROM billing_statements WHERE org_id = ? AND replaces_id = ? LIMIT 1',
        [row.org_id, row.id],
      ),
    ]);
  return {
    invoice: invoice
      ? { number: invoice.number, dueOn: invoice.due_on, dueAt: invoice.due_at }
      : null,
    payments: payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      amountMinor: p.amount_minor,
      refundsPaymentId: p.refunds_payment_id,
      occurredOn: p.occurred_on,
      occurredAt: p.occurred_at,
      reason: p.reason,
      reference: p.reference,
    })),
    creditApplications: apps.map((a) => ({
      creditId: a.credit_id,
      amountMinor: a.amount_minor,
      state: a.state,
    })),
    actions: actions.map((a) => ({
      id: a.id,
      action: a.action,
      fromStatus: a.from_status,
      toStatus: a.to_status,
      fromRevision: a.from_revision,
      toRevision: a.to_revision,
      totalMinor: a.total_minor,
      amountMinor: a.amount_minor,
      reason: a.reason,
      note: a.note,
      source: a.source,
      actor: a.actor_kind && a.actor_id ? { kind: a.actor_kind, id: a.actor_id } : null,
      createdAt: a.created_at,
    })),
    invoiceRef: ref ? { remoteStatus: ref.remote_status, rank: ref.status_rank } : null,
    providerId: account?.provider ?? 'manual',
    previousTotalMinor,
    replaced: replacedBy !== null,
  };
}
