import type { SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError, PreconditionFailedError } from '../../platform/errors.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { findProfileAccess, type ProfileAccess } from './repo-access.ts';

export async function profileAccess(ctx: ServiceContext, session: SessionAuth, write = false) {
  const access = await findProfileAccess(ctx.env.DB, session, ctx.clock.now(), write);
  if (!access)
    throw new ForbiddenError('Sign in again to open your personal details.', 'PROFILE_UNAVAILABLE');
  return access;
}

/** An account can close or revoke a session while a field is being decrypted. */
export async function confirmProfileRead(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  fresh = false,
) {
  const current = await profileAccess(ctx, session, fresh);
  if (
    current.id !== profile.id ||
    current.accessRevision !== profile.accessRevision ||
    current.recoveryEpoch !== profile.recoveryEpoch ||
    current.revision !== profile.revision
  )
    throw profileChanged();
}

export async function profileETag(profile: ProfileAccess) {
  const digest = await sha256Base64Url(
    JSON.stringify([
      'profile',
      profile.id,
      profile.userId,
      profile.accessRevision,
      profile.recoveryEpoch,
      profile.revision,
    ]),
  );
  return `"${digest}"`;
}

export function profileChanged(): PreconditionFailedError {
  return new PreconditionFailedError(
    'Your details changed. Reload and try again.',
    'PROFILE_CHANGED',
  );
}
