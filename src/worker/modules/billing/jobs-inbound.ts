import { retryDelaySeconds } from '../../jobs/retry.ts';
import type { JobOf } from '../../jobs/types.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type InboundPlan, lateInvoice, planInvoiceEvent, planRefund } from './inbound-effects.ts';
import {
  claimInbound,
  customerOrg,
  dueInbound,
  finishInbound,
  getInbound,
  INBOUND_MAX_ATTEMPTS,
  type InboundEnd,
  type InboundRow,
  invoiceExists,
  killInbound,
  purgeUnmatched,
  type RefMirror,
  releaseInbound,
  targetRef,
} from './repo-inbound.ts';
import type { InvoiceRow } from './repo-statement-invoice.ts';
import { statementRow } from './repo-statements.ts';

const RANK: Record<string, { rank: number; status: string }> = {
  'invoice.finalized': { rank: 10, status: 'open' },
  'invoice.payment_failed': { rank: 15, status: 'open' },
  'invoice.uncollectible': { rank: 20, status: 'uncollectible' },
  'invoice.paid': { rank: 30, status: 'paid' },
  'invoice.voided': { rank: 30, status: 'void' },
};

interface Decision {
  end: InboundEnd;
  orgId: string | null;
  mirror: RefMirror | null;
  plan?: InboundPlan | null;
  invoice?: InvoiceRow;
}

/** The pure part of an apply: what the event means for the refs as they are now. */
async function decide(ctx: ServiceContext, row: InboundRow): Promise<Decision> {
  const db = ctx.env.DB;
  const orgId = row.org_id ?? (await customerOrg(db, row.provider, row.remote_customer_id));
  const unmatched = (code: string): Decision => ({
    end: { state: 'unmatched', code },
    orgId,
    mirror: null,
  });
  if (!orgId) return unmatched('BILLING_CUSTOMER_UNKNOWN');
  if (row.type === 'payment.refunded') {
    const payment = row.remote_object_id
      ? await targetRef(db, row.provider, 'payment', row.remote_object_id)
      : null;
    if (!payment || payment.org_id !== orgId) return unmatched('BILLING_REF_UNKNOWN');
    const p = await planRefund(ctx, row, orgId, payment.local_id);
    return 'plan' in p
      ? { end: { state: 'applied', code: null }, orgId, mirror: null, plan: p.plan }
      : { end: p.end, orgId, mirror: null };
  }
  const effect = RANK[row.type];
  if (!effect) {
    // Customer deletion has no handler: the event is logged and nothing changes.
    return unmatched('BILLING_EVENT_UNHANDLED');
  }
  const ref = row.remote_object_id
    ? await targetRef(db, row.provider, 'invoice', row.remote_object_id)
    : null;
  if (!ref || ref.org_id !== orgId) return unmatched('BILLING_REF_UNKNOWN');
  // A repeated failure is a new fact at the same rank: its fact key tells a replay from another attempt.
  const again =
    row.type === 'invoice.payment_failed' &&
    effect.rank === ref.status_rank &&
    ref.remote_status === effect.status;
  if (effect.rank > ref.status_rank || again) {
    const mirror: RefMirror = {
      provider: row.provider,
      entity: 'invoice',
      remoteId: row.remote_object_id as string,
      orgId,
      status: effect.status,
      rank: effect.rank,
      at: row.occurred_at,
    };
    const applied: InboundEnd = { state: 'applied', code: null };
    // A ref whose local id is no statement keeps the S2a behaviour: the mirror only.
    const st = await statementRow(db, orgId, ref.local_id);
    if (!st) return { end: applied, orgId, mirror };
    const p = planInvoiceEvent(ctx, row, st);
    if ('plan' in p) return { end: applied, orgId, mirror, plan: p.plan };
    return { end: p.end, orgId, mirror: p.mirror ? mirror : null };
  }
  if (effect.rank === ref.status_rank && ref.remote_status !== effect.status) {
    ctx.log.error('billing.inbound_conflict', {
      code: 'BILLING_INBOUND_CONFLICT',
      orgId,
      type: row.type,
    });
    return { end: { state: 'conflict', code: 'BILLING_INBOUND_CONFLICT' }, orgId, mirror: null };
  }
  // A finalized behind a paid or failed one still writes the invoice row the later event could not.
  const st = effect.rank < ref.status_rank ? await statementRow(db, orgId, ref.local_id) : null;
  const invoice = st && !(await invoiceExists(db, orgId, st.id)) ? lateInvoice(row, st) : undefined;
  return { end: { state: 'stale', code: null }, orgId, mirror: null, invoice };
}

/**
 * Applies one stored event. A finished event is a no-op; `force` (tests, S4 replay) re-reads the refs for a
 * finished event and still writes nothing, since the rank only moves forward.
 */
export async function applyInboundEvent(
  ctx: ServiceContext,
  eventId: string,
  options: { force?: boolean } = {},
): Promise<string> {
  const row = await getInbound(ctx.env.DB, eventId);
  if (!row) return 'missing';
  const finished = !['received', 'applying'].includes(row.state);
  if (finished) {
    if (options.force) await decide(ctx, row);
    return row.state;
  }
  const now = ctx.clock.now();
  if (row.attempts >= INBOUND_MAX_ATTEMPTS) {
    if (!(await killInbound(ctx, row, now))) return 'in_flight';
    ctx.log.error('billing.inbound_dead', {
      code: 'BILLING_INBOUND_EXHAUSTED',
      provider: row.provider,
    });
    return 'dead';
  }
  const token = ctx.ids.token();
  if (!(await claimInbound(ctx, row, token, now))) return 'in_flight';
  const claimed = { ...row, state: 'applying', attempts: row.attempts + 1 };
  try {
    const d = await decide(ctx, claimed);
    return (
      (await finishInbound(
        ctx,
        claimed,
        token,
        d.end,
        d.orgId,
        d.mirror,
        ctx.clock.now(),
        d.plan,
        d.invoice,
      )) ?? 'lease_lost'
    );
  } catch (error) {
    const code =
      error instanceof AppError ? error.code : (classifyD1Error(error)?.kind ?? 'INTERNAL');
    ctx.log.error('billing.inbound_retry', { code, provider: row.provider });
    await releaseInbound(ctx, claimed, token, code);
    await ctx.env.JOBS.send(
      { kind: 'billing.inbound', eventId },
      { delaySeconds: retryDelaySeconds(claimed.attempts) },
    );
    return 'retry';
  }
}

export async function handleBillingInbound(
  job: JobOf<'billing.inbound'>,
  ctx: ServiceContext,
): Promise<void> {
  await applyInboundEvent(ctx, job.eventId);
}

/** Minute hook: queues the events a first send missed. */
export async function sweepInbound(ctx: ServiceContext): Promise<void> {
  for (const eventId of await dueInbound(ctx.env.DB, ctx.clock.now(), 50))
    await ctx.env.JOBS.send({ kind: 'billing.inbound', eventId });
}

/** Daily hook. */
export async function inboundRetention(ctx: ServiceContext): Promise<void> {
  await purgeUnmatched(ctx, ctx.clock.now());
}
