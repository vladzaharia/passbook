import type { z } from 'zod';
import {
  COLLECTION_STEPS,
  checkAction,
  type StatementAction,
} from '../../../shared/billing/statement-machine.ts';
import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import type {
  PlatformStatementDetailDto,
  StatementMarkFailedBodySchema,
  StatementMarkInvoicedBodySchema,
  StatementMarkPaidBodySchema,
  StatementRefundBodySchema,
  StatementWriteOffBodySchema,
} from '../../../shared/contracts/billing-statement-actions.ts';
import { providerDefinition } from '../../billing/registry.ts';
import type { Actor } from '../../platform/actor.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { accountProvider } from './repo-accounts.ts';
import {
  type CollectFacts,
  collectFacts,
  commitCollect,
  paymentOf,
} from './repo-statement-collect.ts';
import type { Collect, Effect } from './repo-statement-collect-rows.ts';
import { type StatementRow, statementRow } from './repo-statements.ts';
import { statementDetail } from './service-statement-reads.ts';
import { seenStatement } from './service-statement-review.ts';
import { checkDueDate, checkPastDate, dayOf } from './statement-collect-dates.ts';

type Body<T extends z.ZodType> = z.infer<T>;

const usd = (minor: number): string => `$${(minor / 100).toFixed(2)}`;
const changed = () => new ConflictError('The statement changed. Reload it.', 'STATEMENT_CONFLICT');

const REFUSALS: Record<string, string> = {
  INVOICE_NOT_READY: 'The invoice is still being prepared. Try again in a minute.',
  PROVIDER_REMOTE_STATE: 'This invoice is collected by the payment provider. Record it there.',
  STATEMENT_NOT_ACTIONABLE: 'The statement cannot take this action now.',
};

interface Open {
  row: StatementRow;
  provider: string;
  facts: CollectFacts & { customerRemoteId: string; invoiceRemoteId: string };
  event: NonNullable<ReturnType<typeof checkAction> & { ok: true }>['event'];
}

/** The statement, its provider facts and the machine's verdict; a refusal throws its code. */
async function open(
  ctx: ServiceContext,
  orgId: string,
  sid: string,
  action: StatementAction,
  revision: number | null,
): Promise<Open> {
  const row =
    revision === null
      ? await statementRow(ctx.env.DB, orgId, sid)
      : await seenStatement(ctx, orgId, sid, revision);
  if (!row) throw new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');
  const account = await accountProvider(ctx.env.DB, orgId);
  if (!account) throw changed();
  const facts = await collectFacts(ctx.env.DB, account.provider, orgId, sid);
  const check = checkAction(action, {
    status: row.status,
    kind: row.kind,
    totalMinor: row.total_minor,
    remoteState: providerDefinition(account.provider).capabilities.remoteState,
    invoiceRank: facts.invoiceRank,
    replaced: false,
  });
  if (!check.ok) {
    if (check.code === 'PROVIDER_REMOTE_STATE')
      throw new ConflictError(REFUSALS.PROVIDER_REMOTE_STATE as string, 'PROVIDER_REMOTE_STATE');
    throw new ConflictError(REFUSALS[check.code] ?? check.code, check.code);
  }
  if (!facts.customerRemoteId || !facts.invoiceRemoteId)
    throw new ConflictError(REFUSALS.INVOICE_NOT_READY as string, 'INVOICE_NOT_READY');
  return {
    row,
    provider: account.provider,
    facts: facts as Open['facts'],
    event: check.event,
  };
}

interface Fact {
  /** The inbound event, minus the fields every event carries. */
  event: (common: {
    remoteEventId: string;
    occurredAt: number;
    remoteCustomerId: string;
  }) => BillingInboundEvent;
  effect: Effect;
  auditAction: string;
  amountMinor?: number;
  reason?: string;
  invoiceNumber?: string;
}

async function apply(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  o: Open,
  fact: Fact,
): Promise<PlatformStatementDetailDto> {
  const now = ctx.clock.now();
  const { row } = o;
  const event = fact.event({
    remoteEventId: `adm_${ctx.ids.id()}`,
    occurredAt: now,
    remoteCustomerId: o.facts.customerRemoteId,
  });
  const step = COLLECTION_STEPS[event.type as keyof typeof COLLECTION_STEPS];
  const collect: Collect = {
    orgId,
    sid: row.id,
    provider: o.provider,
    status: row.status,
    revision: row.revision,
    totalMinor: row.total_minor,
    now,
    event: event as Collect['event'],
    eventId: ctx.ids.id(),
    today: dayOf(now, row.time_zone),
    effect: fact.effect,
  };
  let next: number;
  try {
    next = await commitCollect(ctx, admin, collect, o.facts, {
      actorType: admin.actorType,
      actorId: admin.actorId,
      orgId,
      action: fact.auditAction,
      targetType: 'billing_statement',
      targetId: row.id,
      detail: {
        kind: row.kind,
        fromStatus: row.status,
        toStatus: step.to,
        fromRevision: row.revision,
        toRevision: row.revision + (step.bumps ? 1 : 0),
        totalMinor: row.total_minor,
        ...(fact.amountMinor === undefined ? {} : { amountMinor: fact.amountMinor }),
        ...(fact.reason ? { reason: fact.reason } : {}),
        eventId: collect.eventId,
      },
    });
  } catch (error) {
    const info = classifyD1Error(error, { triggers: true });
    if (info?.kind === 'unique') {
      if (info.detail.startsWith('billing_invoices.provider') && fact.invoiceNumber)
        throw new ConflictError(
          `Invoice number ${fact.invoiceNumber} is already used.`,
          'INVOICE_NUMBER_TAKEN',
        );
      throw changed();
    }
    if (info?.kind === 'trigger' && info.detail.includes('BILLING_REFUND_EXCEEDS'))
      throw new ConflictError('The refund exceeds the payment.', 'REFUND_EXCEEDS_PAYMENT');
    throw error;
  }
  ctx.log.info(fact.auditAction, { orgId, code: String(next) });
  return statementDetail(ctx, orgId, row.id);
}

export async function markInvoiced(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: Body<typeof StatementMarkInvoicedBodySchema>,
) {
  const o = await open(ctx, orgId, sid, 'mark_invoiced', input.revision);
  const dueAt = checkDueDate(input.dueDate, o.row.issued_at ?? o.row.created_at, o.row.time_zone);
  return apply(ctx, admin, orgId, o, {
    auditAction: 'billing.statement_mark_invoiced',
    invoiceNumber: input.number,
    effect: { kind: 'invoice', number: input.number, dueOn: input.dueDate, dueAt },
    event: (common) => ({
      type: 'invoice.finalized',
      ...common,
      remoteInvoiceId: o.facts.invoiceRemoteId,
      statementId: sid,
      number: input.number,
      dueAt,
      totalMinor: o.row.total_minor,
    }),
  });
}

export async function markPaid(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: Body<typeof StatementMarkPaidBodySchema>,
) {
  const o = await open(ctx, orgId, sid, 'mark_paid', input.revision);
  if (input.amountMinor !== o.row.total_minor)
    throw new ConflictError(
      `The amount must equal the total, ${usd(o.row.total_minor)}.`,
      'PAYMENT_AMOUNT_MISMATCH',
    );
  const at = checkPastDate(input.paidOn, ctx.clock.now(), o.row.time_zone);
  const id = ctx.ids.id();
  return apply(ctx, admin, orgId, o, {
    auditAction: 'billing.statement_mark_paid',
    amountMinor: input.amountMinor,
    effect: {
      kind: 'payment',
      id,
      amountMinor: input.amountMinor,
      on: input.paidOn,
      at,
      ...(input.reference ? { reference: input.reference } : {}),
    },
    event: (common) => ({
      type: 'invoice.paid',
      ...common,
      remoteInvoiceId: o.facts.invoiceRemoteId,
      paidMinor: input.amountMinor,
      paidAt: at,
      remotePaymentId: `man_pay_${id}`,
    }),
  });
}

export async function markFailed(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: Body<typeof StatementMarkFailedBodySchema>,
) {
  const o = await open(ctx, orgId, sid, 'mark_failed', input.revision);
  const at = checkPastDate(input.failedOn, ctx.clock.now(), o.row.time_zone);
  return apply(ctx, admin, orgId, o, {
    auditAction: 'billing.statement_mark_failed',
    reason: input.reason,
    effect: { kind: 'failure', id: ctx.ids.id(), reason: input.reason, on: input.failedOn, at },
    event: (common) => ({
      type: 'invoice.payment_failed',
      ...common,
      remoteInvoiceId: o.facts.invoiceRemoteId,
      reason: input.reason,
    }),
  });
}

export async function writeOff(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: Body<typeof StatementWriteOffBodySchema>,
) {
  const o = await open(ctx, orgId, sid, 'write_off', input.revision);
  return apply(ctx, admin, orgId, o, {
    auditAction: 'billing.statement_write_off',
    reason: input.reason,
    effect: {
      kind: 'write_off',
      id: ctx.ids.id(),
      reason: input.reason,
      ...(input.note ? { note: input.note } : {}),
    },
    event: (common) => ({
      type: 'invoice.uncollectible',
      ...common,
      remoteInvoiceId: o.facts.invoiceRemoteId,
    }),
  });
}

export async function refundStatement(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: Body<typeof StatementRefundBodySchema>,
) {
  const o = await open(ctx, orgId, sid, 'refund', null);
  const payment = await paymentOf(ctx.env.DB, orgId, sid, input.paymentId);
  if (!payment) throw new NotFoundError('Payment not found.', 'STATEMENT_NOT_FOUND');
  if (input.amountMinor > payment.amount_minor - payment.refunded_minor)
    throw new ConflictError('The refund exceeds the payment.', 'REFUND_EXCEEDS_PAYMENT');
  const at = checkPastDate(input.refundedOn, ctx.clock.now(), o.row.time_zone, payment.occurred_on);
  const id = ctx.ids.id();
  return apply(ctx, admin, orgId, o, {
    auditAction: 'billing.statement_refund',
    amountMinor: input.amountMinor,
    reason: input.reason,
    effect: {
      kind: 'refund',
      id,
      paymentId: input.paymentId,
      amountMinor: input.amountMinor,
      on: input.refundedOn,
      at,
      reason: input.reason,
      ...(input.reference ? { reference: input.reference } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
    event: (common) => ({
      type: 'payment.refunded',
      ...common,
      remotePaymentId: `man_pay_${payment.id}`,
      remoteRefundId: `man_ref_${id}`,
      amountMinor: input.amountMinor,
      refundedAt: at,
    }),
  });
}
