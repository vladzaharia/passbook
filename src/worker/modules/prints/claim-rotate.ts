import type { JobOf } from '../../jobs/types.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getHolderPass } from '../holders/repo.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import type { Pass } from '../passes/repo-map.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import type { Actor } from '../passes/service.ts';
import * as claims from './repo-claims.ts';

/** Who rotates: the staff or key that voids or reprints. A holder link has none. */
export interface Rotation {
  /** Absent for a system rotation (queue job, bulk apply): the transfer runs on a job grant. */
  authority?: TenantPassWrite | undefined;
  actor: Actor;
}

/**
 * A print whose claim was delivered put a copy of the pass's wallet credential on a phone. When that print ends, or a new code
 * is asked for, the credential is rotated the way a holder change does it (serial, auth token, scan code and
 * link; registered devices dropped), so the claimed copy stops updating and stops admitting. The holder and
 * owner stay as they are. Returns the pass as it is after, or null when nothing was claimed or a transfer is
 * already pending (its start revoked the old credential).
 *
 * The rotation voids the active print itself (cause `transfer`), so a caller that mints a new print must
 * call this first. A holder's link cannot start a transfer: for a claimed print it is told to ask for a new code.
 */
export async function rotateIfClaimed(
  ctx: ServiceContext,
  pass: Pass,
  rotation: Rotation | undefined,
): Promise<Pass | null> {
  if (!(await claims.claimedActivePrintId(ctx.env.DB, pass.orgId, pass.id))) return null;
  if (!rotation)
    throw new ConflictError(
      'This ticket was added to a phone. Ask for a new code.',
      'PRINT_CLAIMED',
    );
  return rotate(ctx, pass, rotation);
}

/**
 * The check after the write: the print the caller just ended or replaced had its credential delivered in the
 * window between the first check and the write. Rotates then; without a rotation (a holder's link) the
 * rotation is queued, so it runs under a system actor.
 */
export async function rotateIfDelivered(
  ctx: ServiceContext,
  pass: Pass,
  printId: string | undefined,
  rotation: Rotation | undefined,
): Promise<Pass | null> {
  if (!printId || !(await claims.printDelivered(ctx.env.DB, pass.orgId, printId))) return null;
  ctx.log.info('prints.claimed_late', { orgId: pass.orgId, passId: pass.id });
  if (rotation) {
    try {
      return await rotate(ctx, pass, rotation);
    } catch (error) {
      // The write that ended the print is committed: a failed rotation is retried by the queue, not lost.
      ctx.log.error('prints.claimed_rotate_deferred', {
        code: error instanceof AppError ? error.code : 'ERROR',
        orgId: pass.orgId,
        passId: pass.id,
      });
    }
  }
  await queueClaimedRotate(ctx, pass.orgId, pass.id, printId);
  return null;
}

/** Queues the system rotation of a pass whose print was delivered after it ended. */
export async function queueClaimedRotate(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
  printId: string,
): Promise<void> {
  await ctx.env.JOBS.send({ kind: 'prints.claimed_rotate', orgId, passId, printId });
}

/** The queue job: rotates under a system actor. A failure rethrows, so the queue retries. */
export async function handleClaimedRotate(
  job: JobOf<'prints.claimed_rotate'>,
  ctx: ServiceContext,
): Promise<void> {
  const pass = await getPass(ctx.env.DB, job.passId);
  // A job queued before `orgId` was part of it carries none: the pass's own org stands in.
  if (!pass || pass.removedAt !== null || (job.orgId && pass.orgId !== job.orgId)) return;
  if (!(await claims.printDelivered(ctx.env.DB, pass.orgId, job.printId, job.passId))) return;
  const actorId = `claimed_rotate:${job.printId}`;
  // A redelivered job must not rotate again: that would void whatever print the pass has by now.
  if (await claims.rotationDone(ctx.env.DB, pass.orgId, job.passId, actorId)) return;
  const result = await rotate(ctx, pass, { actor: { type: 'system', id: actorId } });
  if (!result)
    ctx.log.info('prints.claimed_rotate_skipped', { orgId: pass.orgId, passId: pass.id });
}

async function rotate(ctx: ServiceContext, pass: Pass, rotation: Rotation): Promise<Pass | null> {
  const holder = await getHolderPass(ctx.env.DB, pass.id, null);
  if (!holder || holder.pendingTransferId) return null;
  await startCredentialTransfer(
    ctx,
    rotation.actor,
    pass.id,
    { holderEmail: holder.holderEmail, ownerUserId: holder.ownerUserId },
    null,
    {
      kind: 'tenant-holder',
      expected: holder,
      ...(rotation.authority ? { authority: rotation.authority } : {}),
      audit: {
        orgId: pass.orgId,
        actorType: rotation.actor.type,
        actorId: rotation.actor.id,
        action: 'print.claimed_rotate',
        targetType: 'pass',
        targetId: pass.id,
      },
    },
  );
  ctx.log.info('prints.claimed_rotated', { orgId: pass.orgId, passId: pass.id });
  return (await getPass(ctx.env.DB, pass.id)) ?? pass;
}
