import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import type { VerifiedInbound } from '../../billing/inbound-token.ts';
import { billingIngressGrant } from '../../jobs/billing-ingress.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists, type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { inList, lt, lte, ne } from '../../platform/authority-expr.ts';
import { BILLING_INBOUND_APPLY_PURPOSE } from '../../platform/authority-restricted/billing-provider.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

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
  occurred_at: number;
  state: string;
  attempts: number;
  lease_token: string | null;
}

const COLUMNS = `id, provider, type, org_id, remote_customer_id, remote_object_id, occurred_at, state, attempts, lease_token`;

const objectIdOf = (e: BillingInboundEvent): string | null =>
  'remoteInvoiceId' in e ? e.remoteInvoiceId : 'remotePaymentId' in e ? e.remotePaymentId : null;

/** Stores the normalized events of one verified delivery; returns the ids of the rows that are new. */
export async function ingestEvents(
  ctx: ServiceContext,
  verified: VerifiedInbound,
  events: readonly BillingInboundEvent[],
  now: number,
): Promise<string[]> {
  const unique = [...new Map(events.map((e) => [e.remoteEventId, e])).values()];
  if (unique.length === 0) return [];
  const g = billingIngressGrant(ctx, verified);
  for (const event of unique)
    g.insertSelect(
      'billing_inbound_events',
      [
        'id',
        'provider',
        'source',
        'remote_event_id',
        'type',
        'remote_customer_id',
        'remote_object_id',
        'occurred_at',
        'received_at',
        'event',
      ],
      [
        ctx.ids.id(),
        verified.provider,
        'webhook',
        event.remoteEventId,
        event.type,
        event.remoteCustomerId,
        objectIdOf(event),
        event.occurredAt,
        now,
        JSON.stringify(event),
      ],
      {
        // One statement checks and inserts, so a repeat or a concurrent twin is skipped, never a failed batch.
        when: [
          tenantSql(
            'NOT EXISTS (SELECT 1 FROM billing_inbound_events e WHERE e.provider = ? AND e.remote_event_id = ?)',
            [verified.provider, event.remoteEventId],
          ),
        ],
        returning: ['id'],
      },
    );
  const results = await g.commit();
  return results.flatMap(
    (r) => (r.results as { id: string }[] | undefined)?.map((x) => x.id) ?? [],
  );
}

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
    `SELECT org_id, status_rank, remote_status FROM billing_provider_refs
     WHERE provider = ? AND entity = ? AND remote_id = ?`,
    [provider, entity, remoteId],
  );

const applyGrant = (ctx: ServiceContext) =>
  jobGrant(ctx, {
    purpose: BILLING_INBOUND_APPLY_PURPOSE,
    job: 'billing-inbound-apply',
    tables: ['billing_inbound_events', 'billing_provider_refs'],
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
 * written then). A mirror write is gated by the lease and the event ends `applied` only if the ref now holds that
 * mirror; otherwise the same batch ends it `conflict` (another status at the same rank) or `stale`.
 */
export async function finishInbound(
  ctx: ServiceContext,
  row: InboundRow,
  token: string,
  end: InboundEnd,
  orgId: string | null,
  mirror: RefMirror | null,
  now: number,
): Promise<InboundEnd['state'] | null> {
  const held = { id: row.id, state: 'applying', lease_token: token };
  const g = applyGrant(ctx);
  const set = (e: InboundEnd) => ({ state: e.state, ...FINISH_SET(e, orgId, row, now) });
  if (!mirror) {
    g.update('billing_inbound_events', { set: set(end), where: held, returning: ['id'] });
    return (await g.commit())[0]?.results?.length === 1 ? end.state : null;
  }
  const ref = {
    org_id: mirror.orgId,
    provider: mirror.provider,
    entity: mirror.entity,
    remote_id: mirror.remoteId,
  };
  g.update('billing_provider_refs', {
    set: {
      remote_status: mirror.status,
      status_rank: mirror.rank,
      last_event_at: mirror.at,
      updated_at: now,
    },
    where: { ...ref, status_rank: lt(mirror.rank) },
    when: [
      tenantSql(
        "EXISTS (SELECT 1 FROM billing_inbound_events e WHERE e.id = ? AND e.state = 'applying' AND e.lease_token = ?)",
        [row.id, token],
      ),
    ],
  });
  const conflict: InboundEnd = { state: 'conflict', code: 'BILLING_INBOUND_CONFLICT' };
  const outcomes: [InboundEnd, GrantCond[]][] = [
    [
      end,
      [
        exists('billing_provider_refs', {
          ...ref,
          status_rank: mirror.rank,
          remote_status: mirror.status,
          last_event_at: mirror.at,
        }),
      ],
    ],
    [
      conflict,
      [
        exists('billing_provider_refs', {
          ...ref,
          status_rank: mirror.rank,
          remote_status: ne(mirror.status),
        }),
      ],
    ],
    [{ state: 'stale', code: null }, []],
  ];
  // Each later statement only matches while the event is still `applying`, so exactly one of them lands.
  for (const [e, when] of outcomes)
    g.update('billing_inbound_events', { set: set(e), where: held, when, returning: ['id'] });
  const results = await g.commit();
  const at = results.findIndex((r, i) => i > 0 && (r.results?.length ?? 0) === 1);
  if (at < 1) return null;
  const landed = outcomes[at - 1]?.[0] ?? null;
  if (landed?.state === 'conflict')
    ctx.log.error('billing.inbound_conflict', {
      code: 'BILLING_INBOUND_CONFLICT',
      orgId: mirror.orgId,
      type: row.type,
    });
  return landed?.state ?? null;
}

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
