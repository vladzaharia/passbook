import { idem } from '../../billing/idem.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { lt, lte } from '../../platform/authority-expr.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import { BILLING_OUTBOX_PURPOSE } from '../../platform/authority-restricted/billing-provider.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export const OUTBOX_LEASE_MS = 60_000;
export const OUTBOX_MAX_ATTEMPTS = 12;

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
}

export interface OutboxEnqueue {
  id: string;
  orgId: string;
  provider: string;
  op: OutboxOp;
  subjectId: string;
  subjectRevision: number;
  idempotencyKey: string;
  now: number;
}

/**
 * Adds the outbox row to the caller's grant, so it commits with the business change or not at all. A platform grant
 * names the org; a tenant grant supplies it. The same key twice leaves one row. The row holds no payload.
 */
export function enqueueOutbox(g: Grant, row: OutboxEnqueue, namesOrg: boolean): void {
  const columns = [
    'id',
    ...(namesOrg ? ['org_id'] : []),
    'provider',
    'op',
    'subject_id',
    'subject_revision',
    'idempotency_key',
    'next_at',
    'created_at',
    'updated_at',
  ];
  const values = [
    row.id,
    ...(namesOrg ? [row.orgId] : []),
    row.provider,
    row.op,
    row.subjectId,
    row.subjectRevision,
    row.idempotencyKey,
    row.now,
    row.now,
    row.now,
  ];
  g.insertSelect('billing_outbox', columns, values, {
    when: [
      notExists('billing_outbox', { provider: row.provider, idempotency_key: row.idempotencyKey }),
    ],
  });
}

/**
 * The first claimable row of the org: due, pending or with an expired lease, and with no earlier row of the
 * same subject still open or dead, so one subject runs in order and a dead row blocks only its own subject.
 */
export function nextCandidate(db: D1Database, orgId: string, now: number) {
  return first<OutboxRow>(
    db,
    `SELECT o.id, o.org_id, o.provider, o.op, o.subject_id, o.subject_revision, o.idempotency_key, o.state,
       o.attempts, o.next_at, o.lease_until, o.lease_token FROM billing_outbox o
     WHERE o.org_id = ? AND o.next_at <= ?
       AND (o.state = 'pending' OR (o.state = 'leased' AND o.lease_until <= ?))
       AND NOT EXISTS (SELECT 1 FROM billing_outbox p
         WHERE p.org_id = o.org_id AND p.subject_id = o.subject_id AND p.id < o.id
           AND p.state IN ('pending','leased','dead'))
     ORDER BY o.id LIMIT 1`,
    [orgId, now, now],
  );
}

/** A newer open `customer.sync` for the subject: this one has nothing to add. */
export async function hasNewerPending(db: D1Database, row: OutboxRow): Promise<boolean> {
  const found = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM billing_outbox WHERE org_id = ? AND subject_id = ? AND op = ? AND id > ?
       AND state IN ('pending','leased') LIMIT 1`,
    [row.org_id, row.subject_id, row.op, row.id],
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

function outboxGrant(ctx: ServiceContext) {
  return jobGrant(ctx, {
    purpose: BILLING_OUTBOX_PURPOSE,
    job: 'billing-outbox',
    tables: ['billing_outbox', 'billing_provider_refs'],
  });
}

/** Takes the lease with a guarded update: of two concurrent claims, one matches. The claim counts as an attempt. */
export async function claimRow(
  ctx: ServiceContext,
  row: OutboxRow,
  token: string,
  now: number,
): Promise<boolean> {
  const g = outboxGrant(ctx);
  g.update('billing_outbox', {
    set: {
      state: 'leased',
      lease_token: token,
      lease_until: now + OUTBOX_LEASE_MS,
      updated_at: now,
    },
    inc: ['attempts'],
    where:
      row.state === 'pending'
        ? { id: row.id, org_id: row.org_id, state: 'pending', next_at: lte(now) }
        : { id: row.id, org_id: row.org_id, state: 'leased', lease_until: lte(now) },
    returning: ['id'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}

/** The fence of every finishing write: this holder's lease, still unexpired in the sense that nobody took it. */
const held = (row: OutboxRow, token: string) => ({
  id: row.id,
  org_id: row.org_id,
  state: 'leased',
  lease_token: token,
});

const RELEASED = { lease_token: null, lease_until: null } as const;

export interface RefWrite {
  id: string;
  entity: 'customer';
  localId: string;
  remoteId: string;
  revision: number;
  closed?: boolean;
  now: number;
}

/** Finishes as done, with the ref the call produced. Nothing is written when the lease was lost. */
export async function finishDone(
  ctx: ServiceContext,
  row: OutboxRow,
  token: string,
  remoteId: string | null,
  ref: RefWrite | null,
  now: number,
): Promise<boolean> {
  const g = outboxGrant(ctx);
  if (ref) {
    const fence = exists('billing_outbox', held(row, token));
    if (ref.closed)
      g.update('billing_provider_refs', {
        set: { remote_status: 'closed', updated_at: ref.now },
        where: {
          org_id: row.org_id,
          provider: row.provider,
          entity: ref.entity,
          local_id: ref.localId,
        },
        when: [fence],
      });
    else
      g.upsert(
        'billing_provider_refs',
        [
          'id',
          'org_id',
          'provider',
          'entity',
          'local_id',
          'remote_id',
          'synced_revision',
          'created_at',
          'updated_at',
        ],
        [
          ref.id,
          row.org_id,
          row.provider,
          ref.entity,
          ref.localId,
          ref.remoteId,
          ref.revision,
          ref.now,
          ref.now,
        ],
        {
          update: ['synced_revision', 'updated_at'],
          where: { synced_revision: lt(ref.revision) },
          when: [fence],
        },
      );
  }
  g.update('billing_outbox', {
    set: { state: 'done', remote_id: remoteId, finished_at: now, updated_at: now, ...RELEASED },
    where: held(row, token),
    returning: ['id'],
  });
  const results = await g.commit();
  return (results[results.length - 1]?.results?.length ?? 0) === 1;
}

/** Back to pending for a later attempt. */
export async function finishRetry(
  ctx: ServiceContext,
  row: OutboxRow,
  token: string,
  code: string,
  nextAt: number,
  now: number,
): Promise<boolean> {
  const g = outboxGrant(ctx);
  g.update('billing_outbox', {
    set: { state: 'pending', next_at: nextAt, last_error_code: code, updated_at: now, ...RELEASED },
    where: held(row, token),
    returning: ['id'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}

/** Ends the row for good: dead (never retried by itself) or superseded (nothing left to send). */
export async function finishEnd(
  ctx: ServiceContext,
  row: OutboxRow,
  token: string,
  end: { state: 'dead'; code: string } | { state: 'superseded' },
  now: number,
): Promise<boolean> {
  const g = outboxGrant(ctx);
  g.update('billing_outbox', {
    set: {
      state: end.state,
      ...(end.state === 'dead' ? { last_error_code: end.code } : {}),
      finished_at: now,
      updated_at: now,
      ...RELEASED,
    },
    where: held(row, token),
    returning: ['id'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}

/** A row whose last lease expired on the final attempt: dead, fenced by the lease it still holds. */
export async function killExpired(ctx: ServiceContext, row: OutboxRow, now: number): Promise<void> {
  if (!row.lease_token) return;
  await finishEnd(
    ctx,
    row,
    row.lease_token,
    { state: 'dead', code: 'BILLING_OUTBOX_EXHAUSTED' },
    now,
  );
}

/** Providers that hold a customer for the org: the ones a close must tell. */
export async function customerProviders(db: D1Database, orgId: string): Promise<string[]> {
  const rows = await all<{ provider: string }>(
    db,
    `SELECT DISTINCT provider FROM billing_provider_refs WHERE org_id = ? AND entity = 'customer'`,
    [orgId],
  );
  return rows.map((r) => r.provider);
}

/** The close's `customer.close` row, written in the close's own batch. The platform grant names the org. */
export function enqueueCustomerClose(
  g: Grant,
  ctx: ServiceContext,
  w: { orgId: string; accountRevision: number; now: number },
  provider: string,
  namesOrg: boolean,
): void {
  enqueueOutbox(
    g,
    {
      id: ctx.ids.id(),
      orgId: w.orgId,
      provider,
      op: 'customer.close',
      subjectId: w.orgId,
      subjectRevision: w.accountRevision + 1,
      idempotencyKey: idem.customerClose(w.orgId),
      now: w.now,
    },
    namesOrg,
  );
}
