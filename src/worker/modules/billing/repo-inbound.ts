import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists, tenantSql } from '../../platform/authority-cond.ts';
import { inList, lt, lte, ne } from '../../platform/authority-expr.ts';
import { BILLING_INBOUND_APPLY_PURPOSE } from '../../platform/authority-restricted/billing-provider.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type InboundPlan, writeInboundPlan } from './inbound-effects.ts';
import { type InvoiceRow, insertInvoice } from './repo-statement-invoice.ts';

export const INBOUND_LEASE_MS = 30_000;
export const INBOUND_MAX_ATTEMPTS = 8;
export const INBOUND_RETENTION_MS = 90 * 86_400_000;
const FINISHED = ['applied', 'stale', 'unmatched', 'conflict', 'dead'];

export interface InboundRow {
  id: string;
  provider: string;
  type: BillingInboundEvent['type'];
  org_id: string | null;
  remote_customer_id: string;
  remote_object_id: string | null;
  source: string;
  event: string;
  occurred_at: number;
  state: string;
  attempts: number;
  lease_token: string | null;
}

const COLUMNS = `id, provider, type, org_id, remote_customer_id, remote_object_id, source, event, occurred_at, state, attempts, lease_token`;

export const getInbound = (db: D1Database, id: string) =>
  first<InboundRow>(db, `SELECT ${COLUMNS} FROM billing_inbound_events WHERE id = ?`, [id]);

export const customerOrg = async (
  db: D1Database,
  provider: string,
  remoteCustomerId: string,
): Promise<string | null> =>
  (
    await first<{ org_id: string }>(
      db,
      `SELECT org_id FROM billing_provider_refs WHERE provider = ? AND entity = 'customer' AND remote_id = ?`,
      [provider, remoteCustomerId],
    )
  )?.org_id ?? null;

export interface TargetRef {
  org_id: string;
  local_id: string;
  status_rank: number;
  remote_status: string | null;
}

export const targetRef = (
  db: D1Database,
  provider: string,
  entity: 'invoice' | 'payment' | 'customer',
  remoteId: string,
) =>
  first<TargetRef>(
    db,
    `SELECT org_id, local_id, status_rank, remote_status FROM billing_provider_refs
     WHERE provider = ? AND entity = ? AND remote_id = ?`,
    [provider, entity, remoteId],
  );

const applyGrant = (ctx: ServiceContext) =>
  jobGrant(ctx, {
    purpose: BILLING_INBOUND_APPLY_PURPOSE,
    job: 'billing-inbound-apply',
    tables: [
      'billing_inbound_events',
      'billing_provider_refs',
      'billing_statements',
      'billing_statement_actions',
      'billing_invoices',
      'billing_payments',
    ],
  });

/** One guarded update takes the lease: of two concurrent claims, one matches. The claim counts as an attempt. */
export async function claimInbound(
  ctx: ServiceContext,
  row: InboundRow,
  token: string,
  now: number,
): Promise<boolean> {
  const g = applyGrant(ctx);
  g.update('billing_inbound_events', {
    set: { state: 'applying', lease_token: token, lease_until: now + INBOUND_LEASE_MS },
    inc: ['attempts'],
    where:
      row.state === 'received'
        ? { id: row.id, state: 'received' }
        : { id: row.id, state: 'applying', lease_until: lte(now) },
    returning: ['id'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}

export interface RefMirror {
  provider: string;
  entity: 'invoice' | 'customer';
  remoteId: string;
  orgId: string;
  status: string;
  rank: number;
  at: number;
}

export type InboundEnd = {
  state: 'applied' | 'stale' | 'unmatched' | 'conflict' | 'dead';
  code: string | null;
};

const FINISH_SET = (end: InboundEnd, orgId: string | null, row: InboundRow, now: number) => ({
  outcome_code: end.code,
  finished_at: now,
  lease_token: null,
  lease_until: null,
  ...(orgId && !row.org_id ? { org_id: orgId } : {}),
});

/**
 * Finishes under the held lease, and returns the state it recorded, or null when the lease was lost (nothing is
 * written then). The plan's rows and the mirror write are gated by the lease and by this event's action row. The
 * event then ends, the first that holds: `applied` (its action row exists, or with no plan the ref holds its
 * mirror), the decided `conflict`, `conflict` at equal rank with another status, `stale` with
 * `BILLING_EFFECT_TAKEN` (its fact key was taken by another event), else `stale`.
 */
export async function finishInbound(
  ctx: ServiceContext,
  row: InboundRow,
  token: string,
  end: InboundEnd,
  orgId: string | null,
  mirror: RefMirror | null,
  now: number,
  plan: InboundPlan | null = null,
  invoice: InvoiceRow | null = null,
): Promise<InboundEnd['state'] | null> {
  const held = { id: row.id, state: 'applying', lease_token: token };
  const g = applyGrant(ctx);
  const set = (e: InboundEnd) => ({ state: e.state, ...FINISH_SET(e, orgId, row, now) });
  if (!mirror && !plan && !invoice) {
    g.update('billing_inbound_events', { set: set(end), where: held, returning: ['id'] });
    return (await g.commit())[0]?.results?.length === 1 ? end.state : null;
  }
  const lease = tenantSql(
    "EXISTS (SELECT 1 FROM billing_inbound_events e WHERE e.id = ? AND e.state = 'applying' AND e.lease_token = ?)",
    [row.id, token],
  );
  if (invoice) insertInvoice(g, invoice, [lease]);
  const took = plan ? writeInboundPlan(g, ctx, plan, row, lease) : null;
  const ref = mirror && {
    org_id: mirror.orgId,
    provider: mirror.provider,
    entity: mirror.entity,
    remote_id: mirror.remoteId,
  };
  if (mirror && ref)
    g.update('billing_provider_refs', {
      set: {
        remote_status: mirror.status,
        status_rank: mirror.rank,
        last_event_at: mirror.at,
        updated_at: now,
      },
      where: { ...ref, status_rank: lt(mirror.rank) },
      when: [lease, ...(took ? [took] : [])],
    });
  const conflict: InboundEnd = { state: 'conflict', code: 'BILLING_INBOUND_CONFLICT' };
  const taken: InboundEnd = { state: 'stale', code: 'BILLING_EFFECT_TAKEN' };
  const outcomes: [InboundEnd, GrantCond[]][] = [[end, took ? [took] : []]];
  if (mirror && ref) {
    if (!took)
      outcomes[0] = [
        end,
        [
          exists('billing_provider_refs', {
            ...ref,
            status_rank: mirror.rank,
            remote_status: mirror.status,
            last_event_at: mirror.at,
          }),
        ],
      ];
    outcomes.push([
      conflict,
      [
        exists('billing_provider_refs', {
          ...ref,
          status_rank: mirror.rank,
          remote_status: ne(mirror.status),
        }),
      ],
    ]);
  }
  if (plan)
    outcomes.push([
      taken,
      [
        exists('billing_statement_actions', {
          org_id: plan.orgId,
          statement_id: plan.sid,
          fact_key: plan.fact,
        }),
      ],
    ]);
  // The statement moved after decide read it (a void, say) and no event took the fact: the payment must show.
  if (plan)
    outcomes.push([
      conflict,
      [
        notExists('billing_statements', {
          org_id: plan.orgId,
          id: plan.sid,
          status: plan.statement.status,
          revision: plan.statement.revision,
        }),
      ],
    ]);
  outcomes.push([{ state: 'stale', code: null }, []]);
  // Each later statement only matches while the event is still `applying`, so exactly one of them lands.
  for (const [e, when] of outcomes)
    g.update('billing_inbound_events', { set: set(e), where: held, when, returning: ['id'] });
  const results = await g.commit();
  const base = results.length - outcomes.length;
  const at = results.findIndex((r, i) => i >= base && (r.results?.length ?? 0) === 1);
  if (at < base) return null;
  const landed = outcomes[at - base]?.[0] ?? null;
  if (landed?.state === 'conflict')
    ctx.log.error('billing.inbound_conflict', {
      code: landed.code ?? conflict.code,
      orgId: orgId ?? '',
      type: row.type,
    });
  return landed?.state ?? null;
}

/** Whether the statement already has its invoice row. */
export const invoiceExists = async (db: D1Database, orgId: string, sid: string) =>
  (await first(db, 'SELECT 1 AS x FROM billing_invoices WHERE statement_id = ? AND org_id = ?', [
    sid,
    orgId,
  ])) !== null;

/** Back to received for another attempt. */
export async function releaseInbound(
  ctx: ServiceContext,
  row: InboundRow,
  token: string,
  code: string,
): Promise<void> {
  const g = applyGrant(ctx);
  g.update('billing_inbound_events', {
    set: { state: 'received', outcome_code: code, lease_token: null, lease_until: null },
    where: { id: row.id, state: 'applying', lease_token: token },
  });
  await g.commit();
}

/** A row on its last attempt cannot take another lease: it ends dead, once any lease on it has expired. */
export async function killInbound(
  ctx: ServiceContext,
  row: InboundRow,
  now: number,
): Promise<boolean> {
  const g = applyGrant(ctx);
  g.update('billing_inbound_events', {
    set: {
      state: 'dead',
      outcome_code: 'BILLING_INBOUND_EXHAUSTED',
      finished_at: now,
      lease_token: null,
      lease_until: null,
    },
    where:
      row.state === 'received'
        ? { id: row.id, state: 'received' }
        : { id: row.id, state: 'applying', lease_token: row.lease_token, lease_until: lte(now) },
    returning: ['id'],
  });
  return ((await g.commit())[0]?.results?.length ?? 0) === 1;
}

/** Rows the first send missed: received for over a minute, or applying with an expired lease. */
export async function dueInbound(db: D1Database, now: number, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM billing_inbound_events
     WHERE (state = 'received' AND received_at <= ?) OR (state = 'applying' AND lease_until <= ?)
     ORDER BY received_at LIMIT ?`,
    [now - 60_000, now, limit],
  );
  return rows.map((r) => r.id);
}

/** Terminal rows that never found an org leave after 90 days. */
export async function purgeUnmatched(ctx: ServiceContext, now: number): Promise<void> {
  const g = applyGrant(ctx);
  g.delete('billing_inbound_events', {
    where: { state: inList(FINISHED), org_id: null, received_at: lt(now - INBOUND_RETENTION_MS) },
  });
  await g.commit();
}
