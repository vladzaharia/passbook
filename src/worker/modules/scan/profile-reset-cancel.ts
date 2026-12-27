import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireDeskActor } from '../people/desk-challenge.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest } from './profile-checks.ts';
import { cancelResetWrite, resetForCancel } from './repo-profile-reset-cancel.ts';

export async function cancelReset(ctx: ServiceContext, actor: ScanActor, id: string) {
  requireDeskActor(actor);
  const [row, digest] = await Promise.all([
    resetForCancel(ctx.env.DB, actor, id),
    profileActorDigest(actor),
  ]);
  if (!row || row.actorDigest !== digest)
    throw new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  if (row.state === 'cancelled') return { cancelled: true as const };
  if (row.state !== 'open' && row.state !== 'approved')
    throw new ConflictError('This desk request is no longer open.', 'PROFILE_DESK_UNAVAILABLE');
  try {
    await cancelResetWrite(ctx, actor, row);
  } catch (error) {
    if (error instanceof AppError && error.status === 409) {
      const winner = await resetForCancel(ctx.env.DB, actor, id);
      if (winner?.actorDigest === digest && winner.state === 'cancelled')
        return { cancelled: true as const };
    }
    throw error;
  }
  return { cancelled: true as const };
}
