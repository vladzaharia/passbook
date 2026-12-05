import type { STATEMENT_LINE_KINDS } from '../../../shared/contracts/billing-statements.ts';
import type { CustomerSync } from '../../billing/provider.ts';
import { all, first } from '../../platform/db.ts';

/** The org's current billing identity for a customer sync; no PII beyond the org name is held here. */
export async function loadCustomerSync(
  db: D1Database,
  orgId: string,
  remoteCustomerId: string | null,
): Promise<CustomerSync | null> {
  const row = await first<{ name: string; revision: number }>(
    db,
    `SELECT o.name AS name, a.revision AS revision FROM billing_accounts a JOIN orgs o ON o.id = a.org_id
     WHERE a.org_id = ?`,
    [orgId],
  );
  if (!row) return null;
  return {
    orgId,
    revision: row.revision,
    currency: 'usd',
    name: row.name,
    email: null,
    country: null,
    taxId: null,
    remoteCustomerId,
  };
}

/** Orgs with a row that is due (pending, or leased and not renewed): one query for the minute sweep. */
export async function dueOrgs(db: D1Database, now: number, limit: number): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT DISTINCT org_id FROM billing_outbox
     WHERE state IN ('pending','leased') AND next_at <= ? LIMIT ?`,
    [now, limit],
  );
  return rows.map((r) => r.org_id);
}

export interface StatementState {
  status: string;
  revision: number;
}

export const statementState = (db: D1Database, orgId: string, statementId: string) =>
  first<StatementState>(
    db,
    'SELECT status, revision FROM billing_statements WHERE id = ? AND org_id = ?',
    [statementId, orgId],
  );

type StatementLineKind = (typeof STATEMENT_LINE_KINDS)[number];

export interface StatementLoad {
  statementId: string;
  revision: number;
  totalMinor: number;
  periodStart: number;
  periodEnd: number;
  lines: {
    position: number;
    kind: StatementLineKind;
    meter: string | null;
    quantity: number | null;
    amountMinor: number;
  }[];
}

/** The statement at its current revision with the lines that carry money; null when it is gone. */
export async function loadStatementLoad(
  db: D1Database,
  orgId: string,
  statementId: string,
): Promise<StatementLoad | null> {
  const s = await first<{
    revision: number;
    total_minor: number;
    period_start_ms: number;
    period_end_ms: number;
  }>(
    db,
    `SELECT revision, total_minor, period_start_ms, period_end_ms FROM billing_statements
     WHERE id = ? AND org_id = ?`,
    [statementId, orgId],
  );
  if (!s) return null;
  const lines = await all<{
    position: number;
    kind: StatementLineKind;
    meter: string | null;
    quantity: number | null;
    amount_minor: number;
  }>(
    db,
    `SELECT position, kind, meter, quantity, amount_minor FROM billing_statement_lines
     WHERE statement_id = ? AND org_id = ? AND statement_revision = ? AND amount_minor <> 0
     ORDER BY position`,
    [statementId, orgId, s.revision],
  );
  return {
    statementId,
    revision: s.revision,
    totalMinor: s.total_minor,
    periodStart: s.period_start_ms,
    periodEnd: s.period_end_ms,
    lines: lines.map((l) => ({
      position: l.position,
      kind: l.kind,
      meter: l.meter,
      quantity: l.quantity,
      amountMinor: l.amount_minor,
    })),
  };
}

export type OutboxOp =
  | 'customer.sync'
  | 'customer.close'
  | 'statement.submit'
  | 'invoice.finalize'
  | 'invoice.void';

export interface OutboxRow {
  id: string;
  org_id: string;
  provider: string;
  op: OutboxOp;
  subject_id: string;
  subject_revision: number;
  idempotency_key: string;
  state: 'pending' | 'leased';
  attempts: number;
  next_at: number;
  lease_until: number | null;
  lease_token: string | null;
  created_at: number;
}

/**
 * The first claimable row of the org: due, pending or with an expired lease, and with no earlier row of the
 * same subject still open or dead, so one subject runs in order and a dead row blocks only its own subject.
 */
export function nextCandidate(db: D1Database, orgId: string, now: number) {
  return first<OutboxRow>(
    db,
    `SELECT o.id, o.org_id, o.provider, o.op, o.subject_id, o.subject_revision, o.idempotency_key, o.state,
       o.attempts, o.next_at, o.lease_until, o.lease_token, o.created_at FROM billing_outbox o
     WHERE o.org_id = ? AND o.next_at <= ?
       AND (o.state = 'pending' OR (o.state = 'leased' AND o.lease_until <= ?))
       AND NOT EXISTS (SELECT 1 FROM billing_outbox p
         WHERE p.org_id = o.org_id AND p.subject_id = o.subject_id
           AND (p.created_at < o.created_at OR (p.created_at = o.created_at AND p.id < o.id))
           AND p.state IN ('pending','leased','dead'))
     ORDER BY o.created_at, o.id LIMIT 1`,
    [orgId, now, now],
  );
}

/** A newer open `customer.sync` for the subject: this one has nothing to add. */
export async function hasNewerPending(db: D1Database, row: OutboxRow): Promise<boolean> {
  const found = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM billing_outbox WHERE org_id = ? AND subject_id = ? AND op = ?
       AND (created_at > ? OR (created_at = ? AND id > ?))
       AND state IN ('pending','leased') LIMIT 1`,
    [row.org_id, row.subject_id, row.op, row.created_at, row.created_at, row.id],
  );
  return found !== null;
}

export interface CustomerRef {
  remote_id: string;
  synced_revision: number;
}

export const customerRef = (db: D1Database, provider: string, orgId: string) =>
  first<CustomerRef>(
    db,
    `SELECT remote_id, synced_revision FROM billing_provider_refs
     WHERE provider = ? AND entity = 'customer' AND local_id = ?`,
    [provider, orgId],
  );

export const invoiceRef = (db: D1Database, provider: string, statementId: string) =>
  first<CustomerRef>(
    db,
    `SELECT remote_id, synced_revision FROM billing_provider_refs
     WHERE provider = ? AND entity = 'invoice' AND local_id = ?`,
    [provider, statementId],
  );
