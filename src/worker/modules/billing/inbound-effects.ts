import { COLLECTION_STEPS } from '../../../shared/billing/statement-machine.ts';
import {
  type BillingInboundEvent,
  BillingInboundEventSchema,
} from '../../../shared/contracts/billing-provider.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { paymentOf, paymentStatementId, writeCollect } from './repo-statement-collect.ts';
import { type Collect, type Effect, insertAction } from './repo-statement-collect-rows.ts';
import type { InvoiceRow } from './repo-statement-invoice.ts';
import { type StatementRow, statementRow } from './repo-statements.ts';
import { dayOf } from './statement-collect-dates.ts';
import { factKey } from './statement-facts.ts';

/** What an applied provider event writes on its statement, beside the ref mirror. */
export interface InboundPlan {
  orgId: string;
  sid: string;
  fact: string;
  /** A collection fact, or null for a remote void (the action row only). */
  collect: Collect | null;
  statement: Pick<StatementRow, 'status' | 'revision' | 'total_minor'>;
}

/** The stored event, as far as planning reads it. */
export interface EventRow {
  id: string;
  provider: string;
  source: string;
  event: string;
  occurred_at: number;
}

/** The terminal states a plan can end an event in without writes. */
export interface PlanEnd {
  state: 'conflict' | 'unmatched';
  code: string;
}

/** Either the writes, or the end the event reaches with none (and whether the mirror still moves). */
export type Planned = { plan: InboundPlan } | { end: PlanEnd; mirror: boolean };

const conflict = (code: string, mirror = false): Planned => ({
  end: { state: 'conflict', code },
  mirror,
});

/** Writes the plan's rows under the apply job's lease; returns the gate that holds once this event's fact landed. */
export function writeInboundPlan(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  p: InboundPlan,
  row: EventRow,
  hold: GrantCond,
): GrantCond {
  const by = row.source === 'poll' ? 'poll' : 'webhook';
  if (p.collect) return writeCollect(g, ctx, p.collect, p.fact, by, [hold]);
  const s = p.statement;
  insertAction(
    g,
    ctx,
    {
      orgId: p.orgId,
      sid: p.sid,
      action: 'remote_voided',
      fact: p.fact,
      from: s.status,
      to: s.status,
      revision: s.revision,
      toRevision: s.revision,
      totalMinor: s.total_minor,
      amountMinor: null,
      reason: null,
      note: null,
      by,
      eventId: row.id,
      now: row.occurred_at,
    },
    [
      exists('billing_statements', {
        org_id: p.orgId,
        id: p.sid,
        status: s.status,
        revision: s.revision,
      }),
      notExists('billing_statement_actions', {
        org_id: p.orgId,
        statement_id: p.sid,
        fact_key: p.fact,
      }),
      hold,
    ],
  );
  return exists('billing_statement_actions', {
    org_id: p.orgId,
    statement_id: p.sid,
    inbound_event_id: row.id,
  });
}

const parse = (row: EventRow): BillingInboundEvent | null => {
  try {
    const r = BillingInboundEventSchema.safeParse(JSON.parse(row.event));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
};

function collectOf(
  ctx: ServiceContext,
  row: EventRow,
  st: StatementRow,
  event: BillingInboundEvent & { type: keyof typeof COLLECTION_STEPS },
  effect: Effect,
  fact: string,
  invoice?: InvoiceRow,
): Planned {
  const now = ctx.clock.now();
  return {
    plan: {
      orgId: st.org_id,
      sid: st.id,
      fact,
      statement: st,
      collect: {
        orgId: st.org_id,
        sid: st.id,
        provider: row.provider,
        status: st.status,
        revision: st.revision,
        totalMinor: st.total_minor,
        now,
        event,
        eventId: row.id,
        today: dayOf(now, st.time_zone),
        effect,
        invoice,
      },
    },
  };
}

/**
 * The invoice row an event can write when the statement has none: paid and failed events carry no number or due
 * date, so they take the remote id and their own time, as a finalized event without them does.
 */
export function invoiceOf(
  row: EventRow,
  st: StatementRow,
  event: BillingInboundEvent,
): InvoiceRow | undefined {
  if (!('remoteInvoiceId' in event)) return undefined;
  if (event.type === 'invoice.finalized' && event.totalMinor !== st.total_minor) return undefined;
  const dueAt = (event.type === 'invoice.finalized' ? event.dueAt : null) ?? event.occurredAt;
  const number =
    (event.type === 'invoice.finalized' ? event.number : null) ?? event.remoteInvoiceId;
  return {
    orgId: st.org_id,
    sid: st.id,
    provider: row.provider,
    remoteInvoiceId: event.remoteInvoiceId,
    number: number.slice(0, 100),
    dueOn: dayOf(dueAt, st.time_zone),
    dueAt,
    totalMinor: st.total_minor,
    eventId: row.id,
    now: row.occurred_at,
  };
}

/** A finalized event that came after a later one: it writes the invoice row only, when the statement has none. */
export function lateInvoice(row: EventRow, st: StatementRow): InvoiceRow | undefined {
  const event = parse(row);
  return event?.type === 'invoice.finalized' && st.status !== 'void'
    ? invoiceOf(row, st, event)
    : undefined;
}

/** What an invoice event does to the statement behind its invoice ref, read now. */
export function planInvoiceEvent(ctx: ServiceContext, row: EventRow, st: StatementRow): Planned {
  const event = parse(row);
  if (!event) return { end: { state: 'unmatched', code: 'BILLING_EVENT_INVALID' }, mirror: false };
  const zone = st.time_zone;
  const id = ctx.ids.id();
  if (event.type === 'invoice.voided') {
    if (st.status !== 'void')
      ctx.log.error('billing.remote_void_unexpected', {
        code: 'BILLING_REMOTE_VOID_UNEXPECTED',
        orgId: st.org_id,
      });
    return {
      plan: {
        orgId: st.org_id,
        sid: st.id,
        fact: factKey.remoteVoided,
        collect: null,
        statement: st,
      },
    };
  }
  if (!(event.type in COLLECTION_STEPS) || event.type === 'payment.refunded')
    return { end: { state: 'unmatched', code: 'BILLING_EVENT_UNHANDLED' }, mirror: false };
  const step = COLLECTION_STEPS[event.type as keyof typeof COLLECTION_STEPS];
  if (!step.from.includes(st.status)) return conflict('BILLING_INBOUND_CONFLICT');
  switch (event.type) {
    case 'invoice.finalized': {
      if (event.totalMinor !== st.total_minor) return conflict('INVOICE_TOTAL_MISMATCH');
      const dueAt = event.dueAt ?? event.occurredAt;
      return collectOf(
        ctx,
        row,
        st,
        event,
        {
          kind: 'invoice',
          number: (event.number ?? event.remoteInvoiceId).slice(0, 100),
          dueOn: dayOf(dueAt, zone),
          dueAt,
        },
        factKey.invoiced,
      );
    }
    case 'invoice.paid':
      if (event.paidMinor !== st.total_minor) return conflict('PAYMENT_AMOUNT_MISMATCH', true);
      return collectOf(
        ctx,
        row,
        st,
        event,
        {
          kind: 'payment',
          id,
          amountMinor: event.paidMinor,
          on: dayOf(event.paidAt, zone),
          at: event.paidAt,
          remoteId: event.remotePaymentId,
        },
        factKey.paid,
        invoiceOf(row, st, event),
      );
    case 'invoice.payment_failed':
      return collectOf(
        ctx,
        row,
        st,
        event,
        {
          kind: 'failure',
          id,
          reason: event.reason,
          on: dayOf(event.occurredAt, zone),
          at: event.occurredAt,
        },
        factKey.failureWebhook(event.remoteInvoiceId, event.occurredAt),
        invoiceOf(row, st, event),
      );
    default:
      return collectOf(
        ctx,
        row,
        st,
        event as BillingInboundEvent & { type: 'invoice.uncollectible' },
        { kind: 'write_off', id, reason: 'uncollectible' },
        factKey.writtenOff,
      );
  }
}

/** A refund names a payment, not an invoice: its payment ref gives the payment, and the payment its statement. */
export async function planRefund(
  ctx: ServiceContext,
  row: EventRow,
  orgId: string,
  paymentId: string,
): Promise<Planned> {
  const event = parse(row);
  if (event?.type !== 'payment.refunded')
    return { end: { state: 'unmatched', code: 'BILLING_EVENT_INVALID' }, mirror: false };
  const db = ctx.env.DB;
  const owner = await paymentStatementId(db, orgId, paymentId);
  const st = owner ? await statementRow(db, orgId, owner) : null;
  const payment = st ? await paymentOf(db, orgId, st.id, paymentId) : null;
  if (!st || !payment)
    return { end: { state: 'unmatched', code: 'BILLING_REF_UNKNOWN' }, mirror: false };
  if (!COLLECTION_STEPS['payment.refunded'].from.includes(st.status))
    return conflict('BILLING_INBOUND_CONFLICT');
  if (event.amountMinor > payment.amount_minor - payment.refunded_minor)
    return conflict('REFUND_EXCEEDS_PAYMENT');
  return collectOf(
    ctx,
    row,
    st,
    event,
    {
      kind: 'refund',
      id: ctx.ids.id(),
      paymentId,
      amountMinor: event.amountMinor,
      on: dayOf(event.refundedAt, st.time_zone),
      at: event.refundedAt,
      reason: 'provider',
      remoteId: event.remoteRefundId,
    },
    factKey.refund(event.remoteRefundId),
  );
}
