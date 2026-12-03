import { COLLECTION_STEPS } from '../../../shared/billing/statement-machine.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import { inList, lt } from '../../platform/authority-expr.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import { BILLING_STATEMENT_COLLECT_PURPOSE } from '../../platform/authority-restricted/billing-collection.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { customerRef } from './repo-outbox-load.ts';
import { type Collect, insertAction, writeEffect } from './repo-statement-collect-rows.ts';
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
/** The statement a payment (not a refund or failure) belongs to. */
export const paymentStatementId = async (db: D1Database, orgId: string, paymentId: string) =>
  (
    await first<{ statement_id: string }>(
      db,
      "SELECT statement_id FROM billing_payments WHERE id = ? AND org_id = ? AND kind = 'payment'",
      [paymentId, orgId],
    )
  )?.statement_id ?? null;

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

/**
 * The statement-side rows of one collection fact, for the admin batch and the webhook apply alike: the action row
 * (once per fact key), the effect row, and the statement step. Returns the gate every later write of the batch uses.
 * `hold` is the caller's own guard (the apply job's lease). Only an admin batch makes a lost step an error.
 */
export function writeCollect(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  c: Collect,
  fact: string,
  by: Actor | 'webhook' | 'poll',
  hold: GrantCond[],
): GrantCond {
  const step = COLLECTION_STEPS[c.event.type];
  const next = c.revision + (step.bumps ? 1 : 0);
  const e = c.effect;
  const at = {
    org_id: c.orgId,
    id: c.sid,
    status: inList([...step.from]),
    revision: c.revision,
  };
  insertAction(
    g,
    ctx,
    {
      orgId: c.orgId,
      sid: c.sid,
      action: step.action,
      fact,
      from: c.status,
      to: step.to,
      revision: c.revision,
      toRevision: next,
      totalMinor: c.totalMinor,
      amountMinor:
        e.kind === 'payment' || e.kind === 'refund'
          ? e.amountMinor
          : e.kind === 'failure' || e.kind === 'write_off'
            ? c.totalMinor
            : null,
      reason:
        e.kind === 'failure' || e.kind === 'write_off' || e.kind === 'refund' ? e.reason : null,
      note: e.kind === 'write_off' || e.kind === 'refund' ? (e.note ?? null) : null,
      by,
      eventId: c.eventId,
      now: c.now,
    },
    [
      exists('billing_statements', at),
      notExists('billing_statement_actions', {
        org_id: c.orgId,
        statement_id: c.sid,
        fact_key: fact,
      }),
      ...hold,
    ],
  );
  const gate = exists('billing_statement_actions', {
    org_id: c.orgId,
    statement_id: c.sid,
    inbound_event_id: c.eventId,
  });
  writeEffect(g, ctx, c, [gate]);
  if (step.bumps || step.to !== c.status) {
    const set: Record<string, string | number> = { status: step.to };
    if (step.to === 'paid' || step.to === 'uncollectible') set.settled_at = c.now;
    g.update('billing_statements', {
      set,
      ...(step.bumps ? { inc: ['revision'] } : {}),
      where: at,
      ...(typeof by === 'string' ? {} : { require: 'one' as const }),
      when: [gate],
    });
  }
  return gate;
}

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
  const gate = writeCollect(g, ctx, c, fact, admin, []);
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
      when: [gate],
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
    { when: [gate] },
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
  return next;
}
