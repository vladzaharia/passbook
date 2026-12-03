import { COLLECTION_STEPS } from '../../../shared/billing/statement-machine.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { inList, lt } from '../../platform/authority-expr.ts';
import { BILLING_STATEMENT_COLLECT_PURPOSE } from '../../platform/authority-restricted/billing-collection.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { customerRef } from './repo-outbox-load.ts';
import { type Collect, writeEffect } from './repo-statement-collect-rows.ts';
import type { Scalar } from './repo-statement-lines.ts';
import { factKey } from './statement-facts.ts';

/** What the collection step reads of the provider side: the remote ids and where the invoice mirror stands. */
export interface CollectFacts {
  customerRemoteId: string | null;
  invoiceRemoteId: string | null;
  /** Null while no invoice ref exists (the outbox has not run). */
  invoiceRank: number | null;
}

export async function collectFacts(
  db: D1Database,
  provider: string,
  orgId: string,
  sid: string,
): Promise<CollectFacts> {
  const customer = await customerRef(db, provider, orgId);
  const invoice = await first<{ remote_id: string; status_rank: number }>(
    db,
    `SELECT remote_id, status_rank FROM billing_provider_refs
     WHERE provider = ? AND entity = 'invoice' AND local_id = ?`,
    [provider, sid],
  );
  return {
    customerRemoteId: customer?.remote_id ?? null,
    invoiceRemoteId: invoice?.remote_id ?? null,
    invoiceRank: invoice?.status_rank ?? null,
  };
}

export interface PaymentRow {
  id: string;
  amount_minor: number;
  occurred_on: string;
  refunded_minor: number;
}

/** The statement's payment, with what is already refunded against it. */
export const paymentOf = (db: D1Database, orgId: string, sid: string, paymentId: string) =>
  first<PaymentRow>(
    db,
    `SELECT p.id, p.amount_minor, p.occurred_on,
            COALESCE((SELECT SUM(r.amount_minor) FROM billing_payments r
                      WHERE r.refunds_payment_id = p.id AND r.org_id = p.org_id), 0) AS refunded_minor
       FROM billing_payments p
      WHERE p.id = ? AND p.org_id = ? AND p.statement_id = ? AND p.kind = 'payment'`,
    [paymentId, orgId, sid],
  );

const REMOTE_STATUS = {
  'invoice.finalized': 'open',
  'invoice.payment_failed': 'open',
  'invoice.paid': 'paid',
  'invoice.uncollectible': 'uncollectible',
} as const;

const factOf = (c: Collect): string => {
  switch (c.effect.kind) {
    case 'invoice':
      return factKey.invoiced;
    case 'payment':
      return factKey.paid;
    case 'write_off':
      return factKey.writtenOff;
    case 'failure':
      return factKey.failureAdmin(c.event.remoteEventId);
    case 'refund':
      return factKey.refund(`man_ref_${c.effect.id}`);
  }
};

const ACTION_COLUMNS = [
  'org_id',
  'id',
  'statement_id',
  'action',
  'fact_key',
  'from_status',
  'to_status',
  'from_revision',
  'to_revision',
  'total_minor',
  'amount_minor',
  'reason',
  'note',
  'source',
  'actor_kind',
  'actor_id',
  'inbound_event_id',
  'created_at',
];

/**
 * An admin's collection fact, applied in the request's own batch: the action row, the effect rows, the statement
 * step, the invoice mirror, the event log row (already `applied`) and the audit row. A lost race aborts the whole
 * batch as `STATEMENT_CONFLICT`, and nothing is written.
 */
export async function commitCollect(
  ctx: ServiceContext,
  admin: Actor,
  c: Collect,
  facts: Pick<CollectFacts, 'customerRemoteId' | 'invoiceRemoteId'>,
  audit: AuditEntry,
): Promise<number> {
  const step = COLLECTION_STEPS[c.event.type];
  const next = c.revision + (step.bumps ? 1 : 0);
  const to = step.to;
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_COLLECT_PURPOSE,
    principal: admin.principal,
    target: c.orgId,
    codes: { lineage: 'STATEMENT_CONFLICT' },
  });
  const fact = factOf(c);
  g.assert('lineage', [
    exists('billing_statements', {
      org_id: c.orgId,
      id: c.sid,
      status: inList([...step.from]),
      revision: c.revision,
    }),
    notExists('billing_statement_actions', {
      org_id: c.orgId,
      statement_id: c.sid,
      fact_key: fact,
    }),
  ]);
  const e = c.effect;
  const amount = e.kind === 'payment' || e.kind === 'refund' ? e.amountMinor : null;
  const reason =
    e.kind === 'failure' || e.kind === 'write_off' || e.kind === 'refund' ? e.reason : null;
  const note = e.kind === 'write_off' || e.kind === 'refund' ? (e.note ?? null) : null;
  const vals: Scalar[] = [
    c.orgId,
    ctx.ids.id(),
    c.sid,
    step.action,
    fact,
    c.status,
    to,
    c.revision,
    next,
    c.totalMinor,
    amount ?? (e.kind === 'failure' || e.kind === 'write_off' ? c.totalMinor : null),
    reason,
    note,
    'admin',
    admin.actorType,
    admin.actorId,
    c.eventId,
    c.now,
  ];
  g.insertSelect('billing_statement_actions', ACTION_COLUMNS, vals, {});
  const gate: [ReturnType<typeof exists>] = [
    exists('billing_statement_actions', {
      org_id: c.orgId,
      statement_id: c.sid,
      inbound_event_id: c.eventId,
    }),
  ];
  writeEffect(g, ctx, c, gate);
  if (step.bumps || to !== c.status) {
    const set: Record<string, string | number> = { status: to };
    if (to === 'paid' || to === 'uncollectible') set.settled_at = c.now;
    g.update('billing_statements', {
      set,
      ...(step.bumps ? { inc: ['revision'] } : {}),
      where: { org_id: c.orgId, id: c.sid, status: inList([...step.from]), revision: c.revision },
      require: 'one',
      when: gate,
    });
  }
  if (step.rank) {
    const status = REMOTE_STATUS[c.event.type as keyof typeof REMOTE_STATUS];
    g.update('billing_provider_refs', {
      set: {
        remote_status: status,
        status_rank: step.rank.to,
        last_event_at: c.now,
        updated_at: c.now,
      },
      where: {
        org_id: c.orgId,
        provider: c.provider,
        entity: 'invoice',
        local_id: c.sid,
        status_rank: lt(step.rank.below),
      },
      require: 'one',
      when: gate,
    });
  }
  g.insertSelect(
    'billing_inbound_events',
    [
      'id',
      'provider',
      'source',
      'remote_event_id',
      'type',
      'org_id',
      'remote_customer_id',
      'remote_object_id',
      'occurred_at',
      'received_at',
      'event',
      'state',
      'finished_at',
      'actor_kind',
      'actor_id',
    ],
    [
      c.eventId,
      c.provider,
      'admin',
      c.event.remoteEventId,
      c.event.type,
      c.orgId,
      facts.customerRemoteId,
      facts.invoiceRemoteId,
      c.now,
      c.now,
      JSON.stringify(c.event),
      'applied',
      c.now,
      admin.actorType,
      admin.actorId,
    ],
    { when: gate },
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
  return next;
}
