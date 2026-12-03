import type { COLLECTION_STEPS } from '../../../shared/billing/statement-machine.ts';
import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import type { StatementStatus } from '../../../shared/contracts/billing-statements.ts';
import type { Actor } from '../../platform/actor.ts';
import type { exists, GrantCond } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type InvoiceRow, insertInvoice } from './repo-statement-invoice.ts';
import type { Scalar } from './repo-statement-lines.ts';

/** The one row an admin fact writes, beside its action row. */
export type Effect =
  | { kind: 'invoice'; number: string; dueOn: string; dueAt: number }
  | {
      kind: 'payment';
      id: string;
      amountMinor: number;
      on: string;
      at: number;
      reference?: string;
      /** The collector's own payment id; an admin payment has none and takes `man_pay_<id>`. */
      remoteId?: string;
    }
  | { kind: 'failure'; id: string; reason: string; on: string; at: number }
  | { kind: 'write_off'; id: string; reason: string; note?: string }
  | {
      kind: 'refund';
      id: string;
      paymentId: string;
      amountMinor: number;
      on: string;
      at: number;
      reason: string;
      reference?: string;
      note?: string;
      remoteId?: string;
    };

export interface Collect {
  orgId: string;
  sid: string;
  provider: string;
  status: StatementStatus;
  revision: number;
  totalMinor: number;
  now: number;
  /** The admin event, already checked against `BillingInboundEventSchema`. */
  event: BillingInboundEvent & { type: keyof typeof COLLECTION_STEPS };
  /** Row id of the inbound event the batch writes. */
  eventId: string;
  /** The local calendar day the fact happened on, for the audit-free rows that carry no date of their own. */
  today: string;
  effect: Effect;
  /** A webhook paid or failed with no invoice row yet (finalized has not landed) writes the facts it carries. */
  invoice?: InvoiceRow;
}

const PAYMENT_COLUMNS = [
  'id',
  'org_id',
  'statement_id',
  'kind',
  'amount_minor',
  'provider',
  'remote_id',
  'refunds_payment_id',
  'occurred_on',
  'occurred_at',
  'reason',
  'reference',
  'inbound_event_id',
  'recorded_at',
];

/** The effect's own rows. Each is gated on this event's action row, so only the first application of a fact writes. */
export function writeEffect(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  c: Collect,
  gate: [ReturnType<typeof exists>],
) {
  const e = c.effect;
  const payment = (
    kind: string,
    amount: number,
    remoteId: string | null,
    refunds: string | null,
    on: string,
    at: number,
    reason: string | null,
    reference: string | null,
  ) => {
    const vals: Scalar[] = [
      (e as { id: string }).id,
      c.orgId,
      c.sid,
      kind,
      amount,
      c.provider,
      remoteId,
      refunds,
      on,
      at,
      reason,
      reference,
      c.eventId,
      c.now,
    ];
    g.insertSelect('billing_payments', PAYMENT_COLUMNS, vals, { when: gate });
  };
  if (c.invoice) insertInvoice(g, c.invoice, gate);
  switch (e.kind) {
    case 'invoice':
      insertInvoice(
        g,
        {
          orgId: c.orgId,
          sid: c.sid,
          provider: c.provider,
          remoteInvoiceId: (c.event as { remoteInvoiceId: string }).remoteInvoiceId,
          number: e.number,
          dueOn: e.dueOn,
          dueAt: e.dueAt,
          totalMinor: c.totalMinor,
          eventId: c.eventId,
          now: c.now,
        },
        gate,
      );
      return;
    case 'payment':
      payment(
        'payment',
        e.amountMinor,
        e.remoteId ?? `man_pay_${e.id}`,
        null,
        e.on,
        e.at,
        null,
        e.reference ?? null,
      );
      g.insertSelect(
        'billing_provider_refs',
        [
          'id',
          'org_id',
          'provider',
          'entity',
          'local_id',
          'remote_id',
          'remote_status',
          'status_rank',
          'synced_revision',
          'created_at',
          'updated_at',
        ],
        [
          ctx.ids.id(),
          c.orgId,
          c.provider,
          'payment',
          e.id,
          e.remoteId ?? `man_pay_${e.id}`,
          'paid',
          30,
          0,
          c.now,
          c.now,
        ],
        { when: gate },
      );
      return;
    case 'failure':
      payment('failure', c.totalMinor, null, null, e.on, e.at, e.reason, null);
      return;
    case 'write_off':
      payment('write_off', c.totalMinor, null, null, c.today, c.now, e.reason, null);
      return;
    case 'refund':
      payment(
        'refund',
        e.amountMinor,
        e.remoteId ?? `man_ref_${e.id}`,
        e.paymentId,
        e.on,
        e.at,
        e.reason,
        e.reference ?? null,
      );
  }
}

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

export interface ActionInput {
  orgId: string;
  sid: string;
  action: string;
  fact: string;
  from: string;
  to: string;
  revision: number;
  toRevision: number;
  totalMinor: number;
  amountMinor: number | null;
  reason: string | null;
  note: string | null;
  /** The admin, or the provider source of a webhook or poll event. */
  by: Actor | 'webhook' | 'poll';
  eventId: string;
  now: number;
}

/** The fact's action row: what every other write of the fact is gated on. */
export function insertAction(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  a: ActionInput,
  when: GrantCond[],
) {
  const admin = typeof a.by === 'string' ? null : a.by;
  const vals: Scalar[] = [
    a.orgId,
    ctx.ids.id(),
    a.sid,
    a.action,
    a.fact,
    a.from,
    a.to,
    a.revision,
    a.toRevision,
    a.totalMinor,
    a.amountMinor,
    a.reason,
    a.note,
    admin ? 'admin' : (a.by as string),
    admin?.actorType ?? null,
    admin?.actorId ?? null,
    a.eventId,
    a.now,
  ];
  g.insertSelect('billing_statement_actions', ACTION_COLUMNS, vals, { when });
}
