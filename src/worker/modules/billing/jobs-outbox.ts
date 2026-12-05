import { callProvider } from '../../billing/call.ts';
import { ProviderConflict, ProviderRejected, ProviderUnavailable } from '../../billing/errors.ts';
import type { BillingProvider } from '../../billing/provider.ts';
import { providerDefinition, providerFor } from '../../billing/registry.ts';
import { retryDelaySeconds } from '../../jobs/retry.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import { createSafeFetch } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  isStatementOp,
  type OutboxDone,
  performStatementOp,
  statementSuperseded,
} from './outbox-statement-ops.ts';
import {
  claimRow,
  finishDone,
  finishEnd,
  finishRetry,
  killExpired,
  OUTBOX_MAX_ATTEMPTS,
} from './repo-outbox.ts';
import {
  customerRef,
  dueOrgs,
  hasNewerPending,
  loadCustomerSync,
  nextCandidate,
  type OutboxRow,
} from './repo-outbox-load.ts';

const ROWS_PER_MESSAGE = 10;

/** `billing.outbox`: claims and sends the org's due rows in order, at most ten per message. */
export async function handleBillingOutbox(
  job: JobOf<'billing.outbox'>,
  ctx: ServiceContext,
): Promise<void> {
  for (let i = 0; i < ROWS_PER_MESSAGE; i++) {
    const now = ctx.clock.now();
    const row = await nextCandidate(ctx.env.DB, job.orgId, now);
    if (!row) return;
    if (row.state === 'leased' && row.attempts >= OUTBOX_MAX_ATTEMPTS) {
      if (await killExpired(ctx, row, now)) logDead(ctx, row, 'BILLING_OUTBOX_EXHAUSTED');
      continue;
    }
    const token = ctx.ids.token();
    if (!(await claimRow(ctx, row, token, now))) continue;
    await runRow(ctx, { ...row, state: 'leased', attempts: row.attempts + 1 }, token);
  }
}

function logDead(ctx: ServiceContext, row: OutboxRow, code: string): void {
  ctx.log.error('billing.outbox_dead', { orgId: row.org_id, op: row.op, code });
}

async function superseded(ctx: ServiceContext, row: OutboxRow): Promise<boolean> {
  if (isStatementOp(row.op)) return statementSuperseded(ctx, row);
  if (row.op !== 'customer.sync') return false;
  if (await hasNewerPending(ctx.env.DB, row)) return true;
  const ref = await customerRef(ctx.env.DB, row.provider, row.org_id);
  return ref !== null && row.subject_revision < ref.synced_revision;
}

async function perform(
  ctx: ServiceContext,
  provider: BillingProvider,
  row: OutboxRow,
): Promise<OutboxDone | 'nothing'> {
  const call = { now: ctx.clock.now(), idempotencyKey: row.idempotency_key };
  const def = providerDefinition(row.provider);
  const ref = await customerRef(ctx.env.DB, row.provider, row.org_id);
  if (row.op === 'customer.sync') {
    const input = await loadCustomerSync(ctx.env.DB, row.org_id, ref?.remote_id ?? null);
    if (!input) return 'nothing';
    const { remoteCustomerId } = await callProvider(def, ctx.log, () =>
      provider.syncCustomer(call, { ...input, revision: row.subject_revision }),
    );
    return {
      remoteId: remoteCustomerId,
      ref: {
        id: ctx.ids.id(),
        entity: 'customer',
        localId: row.org_id,
        remoteId: remoteCustomerId,
        revision: row.subject_revision,
        now: call.now,
      },
    };
  }
  if (row.op === 'customer.close') {
    if (!ref) return 'nothing';
    await callProvider(def, ctx.log, () =>
      provider.closeCustomer(call, { orgId: row.org_id, remoteCustomerId: ref.remote_id }),
    );
    return {
      remoteId: ref.remote_id,
      ref: {
        id: ctx.ids.id(),
        entity: 'customer',
        localId: row.org_id,
        remoteId: ref.remote_id,
        revision: ref.synced_revision,
        closed: true,
        now: call.now,
      },
    };
  }
  return performStatementOp(ctx, provider, def, row, ref);
}

async function runRow(ctx: ServiceContext, row: OutboxRow, token: string): Promise<void> {
  if (await superseded(ctx, row)) {
    await finishEnd(ctx, row, token, { state: 'superseded' }, ctx.clock.now());
    return;
  }
  let done: OutboxDone | 'nothing';
  try {
    const provider = providerFor(
      ctx.env as unknown as Record<string, unknown>,
      { fetch: createSafeFetch(), log: ctx.log },
      row.provider,
    );
    done = await perform(ctx, provider, row);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    await settleError(ctx, row, token, error);
    return;
  }
  const now = ctx.clock.now();
  const ok =
    done === 'nothing'
      ? await finishEnd(ctx, row, token, { state: 'superseded' }, now)
      : await finishDone(ctx, row, token, done.remoteId, done.ref, now);
  if (!ok)
    ctx.log.warn('billing.outbox_lease_lost', {
      code: 'BILLING_LEASE_LOST',
      orgId: row.org_id,
      op: row.op,
    });
}

/** A provider's answer to one row never throws: it retries, or ends the row. */
async function settleError(
  ctx: ServiceContext,
  row: OutboxRow,
  token: string,
  error: AppError,
): Promise<void> {
  const now = ctx.clock.now();
  if (error instanceof ProviderUnavailable && row.attempts < OUTBOX_MAX_ATTEMPTS) {
    const nextAt = now + retryDelaySeconds(row.attempts) * 1000;
    await finishRetry(ctx, row, token, error.code, nextAt, now);
    return;
  }
  let code = error.code;
  if (error instanceof ProviderRejected) code = `${error.code}:${error.reason}`;
  if (error instanceof ProviderConflict)
    ctx.log.error('billing.provider_conflict', { orgId: row.org_id, op: row.op, code });
  await finishEnd(ctx, row, token, { state: 'dead', code }, now);
  logDead(ctx, row, code);
}

/** Minute hook: one message per org with a due row. */
export async function sweepOutbox(ctx: ServiceContext): Promise<void> {
  for (const orgId of await dueOrgs(ctx.env.DB, ctx.clock.now(), 50))
    await ctx.env.JOBS.send({ kind: 'billing.outbox', orgId });
}
