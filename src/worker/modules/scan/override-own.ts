import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { overrideNotAccepted } from './override-errors.ts';
import { getOverride, type OverrideRow } from './repo-override.ts';

export const challengeInvalid = (): AppError =>
  new AppError('BADGE_CHALLENGE_INVALID', 400, 'Scan the badge again.');

/** The requester's own device and sign-in, and a still-open override of that device. */
export async function ownOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<{ row: OverrideRow; scannerId: string }> {
  const scanner = actor.scanner;
  if (actor.principal !== 'scanner' || actor.terminal || !scanner || !actor.staff)
    throw overrideNotAccepted();
  const row = await getOverride(ctx.env.DB, actor.orgId, actor.mode, id);
  if (
    !row ||
    row.scannerId !== scanner.id ||
    row.requesterStaffId !== actor.staff.id ||
    row.expiresAt <= ctx.clock.now()
  )
    throw challengeInvalid();
  return { row, scannerId: scanner.id };
}
