import type { GuestInvite } from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { guestOptions, guestStatus, issueInvite } from './repo-party-invites.ts';
import { preselectionTarget } from './repo-party-target.ts';

const changed = () => new ConflictError('Choose the current entry again.', 'ADMISSION_CHANGED');
export async function inviteGuest(ctx: ServiceContext, session: SessionAuth, input: GuestInvite) {
  if (session.userId !== input.expectedUserId) throw new ForbiddenError();
  const now = ctx.clock.now();
  const target = await preselectionTarget(ctx.env.DB, session, input, now);
  if (
    !target?.allowanceId ||
    target.remaining < 1 ||
    target.visitLimit < (input.slot ?? 1) ||
    target.places < 1 + (input.slot ?? 1) ||
    target.arrivals < 1 + (input.slot ?? 1)
  )
    throw changed();
  const code = ctx.ids.token();
  const id = ctx.ids.id();
  const expiresAt = Math.min(now + 120000, target.closesAt);
  await issueInvite(ctx, session, input, target, {
    id,
    expiresAt,
    tokenHash: await sha256Hex(code),
  });
  return { id, code, expiresAt };
}

export async function guestTicketOptions(ctx: ServiceContext, session: SessionAuth, code: string) {
  return guestOptions(ctx.env.DB, session, await sha256Hex(code), ctx.clock.now());
}

export async function invitationStatus(ctx: ServiceContext, session: SessionAuth, id: string) {
  const state = await guestStatus(ctx.env.DB, session, id, ctx.clock.now());
  if (!state) throw changed();
  return state.approvalId
    ? { status: 'approved' as const, approvalId: state.approvalId, expiresAt: state.expiresAt }
    : { status: 'waiting' as const };
}
