import { ConflictError, ForbiddenError } from '../../../platform/errors.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { invalidInvitation } from './challenge.ts';
import { type PlatformRow, platformByHash } from './repo-platform.ts';
import type { InviteState } from './resolve.ts';

export interface PlatformInvite {
  row: PlatformRow;
  state: InviteState;
  /** Past `expires_at` but inside the claim window: it may be finished, not started again. */
  late: boolean;
  groups: string[];
  developer: boolean;
  personal: boolean;
  platformAdmin: boolean;
}

export function platformInviteOf(row: PlatformRow, now: number): PlatformInvite | null {
  let groups: unknown;
  try {
    groups = JSON.parse(row.groups);
  } catch {
    return null;
  }
  if (!Array.isArray(groups) || !groups.every((g): g is string => typeof g === 'string'))
    return null;
  const state: InviteState =
    row.accepted_at !== null
      ? 'accepted'
      : row.revoked_at !== null || row.creator_dead === 1 || row.org_ended === 1
        ? 'revoked'
        : now >= row.claim_until
          ? 'expired'
          : 'pending';
  return {
    row,
    state,
    late: state === 'pending' && now >= row.expires_at,
    groups,
    developer: row.developer === 1,
    personal: row.personal === 1,
    platformAdmin: row.platform_admin === 1,
  };
}

/** The platform invitation a `p_` secret names, or null. */
export async function resolvePlatform(
  ctx: ServiceContext,
  secret: string,
): Promise<PlatformInvite | null> {
  const row = await platformByHash(ctx.env.DB, await sha256Hex(secret), ctx.clock.now());
  return row ? platformInviteOf(row, ctx.clock.now()) : null;
}

/** Why an invitation that is not pending is refused: its paired org invitation ended, or it is invalid or expired. */
export const platformRefusal = (invite: PlatformInvite | null) =>
  invite?.state === 'revoked' && invite.row.revoked_at === null && invite.row.org_ended === 1
    ? new ConflictError(
        'The organization withdrew or replaced this invitation. Ask for a new one.',
        'PROVISION_ORG_INVITATION_ENDED',
      )
    : invalidInvitation();

export const mismatch = () =>
  new ForbiddenError("This account doesn't use the invited address.", 'INVITATION_EMAIL_MISMATCH');
