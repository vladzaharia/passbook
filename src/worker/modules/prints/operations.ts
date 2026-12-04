import { modeOf } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { OperationRunner, OperationRunners } from '../operations/registry.ts';
import { releaseLease } from '../operations/repo.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { bulkPrincipalOf, readStoredBulk, writeBulkStatus } from './bulk-status.ts';

const jobOf = (op: { orgId: string | null; target: { type: string; id: string } | null }) => {
  if (!op.orgId || op.target?.type !== 'print-job')
    throw new NotFoundError('Print job not found.', 'PRINT_JOB_NOT_FOUND');
  return { orgId: op.orgId, jobId: op.target.id };
};

/** A retry is the starter's own: passes:operate in the org, and the job is the caller's (or the caller manages the org). */
const authorizeRetry: NonNullable<OperationRunner['authorizeRetry']> = async (ctx, op, caller) => {
  const { orgId, jobId } = jobOf(op);
  await tenantAuthorityOf(ctx, caller, orgId, 'passes:operate');
  const stored = await readStoredBulk(ctx.env.BUCKET, orgId, jobId);
  if (!stored) throw new NotFoundError('Print job not found.', 'PRINT_JOB_NOT_FOUND');
  // As the routes: org admins act on every job of the org, anyone else on their own.
  const seeAll = await tenantAuthorityOf(ctx, caller, orgId, 'org:manage').then(
    () => true,
    () => false,
  );
  if ((stored.userId !== bulkPrincipalOf(caller) && !seeAll) || stored.mode !== modeOf(caller))
    throw new ForbiddenError();
};

/**
 * Renders again: the job goes back to pending and its message is sent. The lease `operation.run` took is let
 * go first, because the job writes without one. The prints already exist, so nothing is minted twice.
 */
const run: NonNullable<OperationRunner['run']> = async (ctx, op, lease) => {
  const { orgId, jobId } = jobOf(op);
  await releaseLease(ctx.env.DB, op.id, op.attempt, lease);
  const stored = await readStoredBulk(ctx.env.BUCKET, orgId, jobId);
  if (!stored) throw new NotFoundError('Print job not found.', 'PRINT_JOB_NOT_FOUND');
  if (stored.state !== 'ready')
    await writeBulkStatus(ctx.env.BUCKET, orgId, jobId, {
      ...stored,
      state: 'pending',
      at: ctx.clock.now(),
    });
  await ctx.env.JOBS.send({
    kind: 'prints.bulk',
    orgId,
    jobId,
    passIds: stored.passIds,
    face: stored.face ?? 'all',
    operationId: op.id,
    attempt: op.attempt,
  });
};

export const operationRunners: OperationRunners = { 'prints.bulk': { run, authorizeRetry } };
