import { retryDelaySeconds } from '../../jobs/retry.ts';
import type { JobOf } from '../../jobs/types.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  claimInbound,
  customerOrg,
  dueInbound,
  finishInbound,
  getInbound,
  INBOUND_MAX_ATTEMPTS,
  type InboundEnd,
  type InboundRow,
  killInbound,
  purgeUnmatched,
  type RefMirror,
  releaseInbound,
  targetRef,
} from './repo-inbound.ts';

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
  const effect = RANK[row.type];
  if (!effect) {
    // S2a mirrors invoices only: refunds and customer deletion wait for S2b's handlers.
    return unmatched('BILLING_EVENT_UNHANDLED');
  }
  const ref = row.remote_object_id
    ? await targetRef(db, row.provider, 'invoice', row.remote_object_id)
    : null;
  if (!ref || ref.org_id !== orgId) return unmatched('BILLING_REF_UNKNOWN');
  if (effect.rank > ref.status_rank)
    return {
      end: { state: 'applied', code: null },
      orgId,
      mirror: {
        provider: row.provider,
        entity: 'invoice',
        remoteId: row.remote_object_id as string,
        orgId,
        status: effect.status,
        rank: effect.rank,
        at: row.occurred_at,
      },
    };
  if (effect.rank === ref.status_rank && ref.remote_status !== effect.status) {
    ctx.log.error('billing.inbound_conflict', {
      code: 'BILLING_INBOUND_CONFLICT',
      orgId,
      type: row.type,
    });
    return { end: { state: 'conflict', code: 'BILLING_INBOUND_CONFLICT' }, orgId, mirror: null };
  }
  return { end: { state: 'stale', code: null }, orgId, mirror: null };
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
      (await finishInbound(ctx, claimed, token, d.end, d.orgId, d.mirror, ctx.clock.now())) ??
      'lease_lost'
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
