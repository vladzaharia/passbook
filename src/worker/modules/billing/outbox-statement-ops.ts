import { lineLabel } from '../../../shared/copy/billing-statement-lines.ts';
import { callProvider } from '../../billing/call.ts';
import { ProviderConflict, ProviderRejected } from '../../billing/errors.ts';
import { idem } from '../../billing/idem.ts';
import type {
  BillingProvider,
  BillingProviderDefinition,
  ProviderCall,
  RemoteInvoice,
} from '../../billing/provider.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RefWrite } from './repo-outbox.ts';
import {
  type CustomerRef,
  invoiceRef,
  loadCustomerSync,
  loadStatementLoad,
  type OutboxRow,
  statementState,
} from './repo-outbox-load.ts';

export interface OutboxDone {
  remoteId: string | null;
  ref: RefWrite | readonly RefWrite[] | null;
}

const STATEMENT_OPS: ReadonlySet<string> = new Set([
  'statement.submit',
  'invoice.finalize',
  'invoice.void',
]);

export const isStatementOp = (op: string): boolean => STATEMENT_OPS.has(op);

/** Rank of an invoice mirror the outbox writes (D14). Ranks 10 to 30 come from applied events, except our own void. */
const SENT_RANK: Readonly<Record<string, number>> = { draft: 0, awaiting_admin: 0, open: 5 };
const VOID_RANK = 30;

/**
 * Submit and finalize have nothing to send once the statement left `issued` at their revision. A void never
 * supersedes: it runs after any in-flight submit, in subject order.
 */
export async function statementSuperseded(ctx: ServiceContext, row: OutboxRow): Promise<boolean> {
  if (row.op === 'invoice.void') return false;
  const s = await statementState(ctx.env.DB, row.org_id, row.subject_id);
  return s?.status !== 'issued' || s.revision !== row.subject_revision;
}

function invoiceWrite(
  ctx: ServiceContext,
  row: OutboxRow,
  remote: RemoteInvoice,
  status: string,
  rank: number,
  now: number,
): RefWrite {
  return {
    id: ctx.ids.id(),
    entity: 'invoice',
    localId: row.subject_id,
    remoteId: remote.remoteInvoiceId,
    status,
    rank,
    revision: row.subject_revision,
    now,
  };
}

function sentWrite(ctx: ServiceContext, row: OutboxRow, remote: RemoteInvoice, now: number) {
  const rank = SENT_RANK[remote.status];
  if (rank === undefined)
    throw new ProviderConflict('The provider reports a state this statement cannot be in yet.');
  return invoiceWrite(ctx, row, remote, remote.status, rank, now);
}

/** The customer ref of the org, synced inline under the account's own key when the statement got there first. */
async function ensureCustomer(
  ctx: ServiceContext,
  provider: BillingProvider,
  def: BillingProviderDefinition,
  row: OutboxRow,
  customer: CustomerRef | null,
  now: number,
): Promise<{ remoteId: string; write: RefWrite | null }> {
  if (customer) return { remoteId: customer.remote_id, write: null };
  const input = await loadCustomerSync(ctx.env.DB, row.org_id, null);
  if (!input) throw new ProviderRejected('CUSTOMER_GONE');
  const call: ProviderCall = { now, idempotencyKey: idem.customerSync(row.org_id, input.revision) };
  const { remoteCustomerId } = await callProvider(def, ctx.log, () =>
    provider.syncCustomer(call, input),
  );
  return {
    remoteId: remoteCustomerId,
    write: {
      id: ctx.ids.id(),
      entity: 'customer',
      localId: row.org_id,
      remoteId: remoteCustomerId,
      revision: input.revision,
      now,
    },
  };
}

/** Sends one statement operation. `'nothing'` ends the row as superseded. */
export async function performStatementOp(
  ctx: ServiceContext,
  provider: BillingProvider,
  def: BillingProviderDefinition,
  row: OutboxRow,
  customer: CustomerRef | null,
): Promise<OutboxDone | 'nothing'> {
  const now = ctx.clock.now();
  const call: ProviderCall = { now, idempotencyKey: row.idempotency_key };
  const ref = await invoiceRef(ctx.env.DB, row.provider, row.subject_id);
  if (row.op === 'invoice.void') {
    if (!ref) return 'nothing';
    const remote = await callProvider(def, ctx.log, () =>
      provider.voidInvoice(call, { remoteInvoiceId: ref.remote_id, statementId: row.subject_id }),
    );
    return {
      remoteId: remote.remoteInvoiceId,
      ref: invoiceWrite(ctx, row, remote, 'void', VOID_RANK, now),
    };
  }
  if (row.op === 'invoice.finalize') {
    if (!ref) throw new ProviderRejected('INVALID', 'The invoice was never submitted.');
    const remote = await callProvider(def, ctx.log, () =>
      provider.finalizeInvoice(call, {
        remoteInvoiceId: ref.remote_id,
        statementId: row.subject_id,
      }),
    );
    return { remoteId: remote.remoteInvoiceId, ref: sentWrite(ctx, row, remote, now) };
  }
  const st = await loadStatementLoad(ctx.env.DB, row.org_id, row.subject_id);
  if (!st) return 'nothing';
  const lines = st.lines.map((l) => ({
    seq: l.position,
    kind: l.kind,
    description: lineLabel(l),
    quantity: l.quantity ?? 1,
    amountMinor: l.amountMinor,
  }));
  if (lines.reduce((sum, l) => sum + l.amountMinor, 0) !== st.totalMinor)
    throw new ProviderRejected('INVALID', 'The statement lines do not add up to its total.');
  const cust = await ensureCustomer(ctx, provider, def, row, customer, now);
  const remote = await callProvider(def, ctx.log, () =>
    provider.submitStatement(call, {
      statementId: row.subject_id,
      orgId: row.org_id,
      revision: st.revision,
      remoteCustomerId: cust.remoteId,
      currency: 'usd',
      periodStart: st.periodStart,
      periodEnd: st.periodEnd,
      lines,
      totalMinor: st.totalMinor,
    }),
  );
  if (remote.totalMinor !== st.totalMinor) throw new ProviderConflict();
  const writes = [sentWrite(ctx, row, remote, now)];
  return {
    remoteId: remote.remoteInvoiceId,
    ref: cust.write ? [cust.write, ...writes] : writes,
  };
}
