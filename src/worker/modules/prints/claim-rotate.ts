import { ConflictError } from '../../platform/errors.ts';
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
  authority: TenantPassWrite;
  actor: Actor;
}

/**
 * A claimed print put a copy of the pass's wallet credential on a phone. When that print ends, or a new code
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
  if (!(await claims.claimedActivePrintId(ctx.env.DB, pass.id))) return null;
  if (!rotation)
    throw new ConflictError(
      'This ticket was added to a phone. Ask for a new code.',
      'PRINT_CLAIMED',
    );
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
      authority: rotation.authority,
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
