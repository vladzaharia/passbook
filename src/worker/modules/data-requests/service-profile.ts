import type { z } from 'zod';
import type { ProfilePrivacyChangeSchema } from '../../../shared/contracts/profile-privacy.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileChanged, profileETag } from '../people/access.ts';
import { portraitHistory } from '../people/media.ts';
import { changePrivacy, privacyAccess, sharingIndex } from '../people/repo-retention.ts';
import { myNameHistory, myProfile } from '../people/service.ts';

async function owner(ctx: ServiceContext, session: SessionAuth) {
  const profile = await privacyAccess(ctx.env.DB, session, ctx.clock.now());
  if (!profile)
    throw new ForbiddenError(
      'Sign in again to manage your personal details.',
      'PROFILE_UNAVAILABLE',
    );
  return profile;
}

export async function profilePrivacy(ctx: ServiceContext, session: SessionAuth) {
  const profile = await owner(ctx, session);
  return { status: profile.status, etag: await profileETag(profile) };
}

export async function updateProfilePrivacy(
  ctx: ServiceContext,
  session: SessionAuth,
  body: z.infer<typeof ProfilePrivacyChangeSchema>,
  ifMatch: string | undefined,
) {
  if (session.userId !== body.expectedUserId)
    throw new ForbiddenError('Your account changed. Sign in again.');
  const profile = await owner(ctx, session);
  if (profile.status === body.status)
    return { status: profile.status, etag: await profileETag(profile) };
  if (profile.status === 'erased' || ifMatch !== (await profileETag(profile)))
    throw profileChanged();
  if (!(await changePrivacy(ctx.env.DB, session, profile, ctx.clock.now(), body.status)))
    throw profileChanged();
  return profilePrivacy(ctx, session);
}

/** A personal export is streamed back to its owner. No shared copy or public download URL is created. */
export async function exportProfile(ctx: ServiceContext, session: SessionAuth) {
  const access = await owner(ctx, session);
  if (access.status !== 'active')
    throw new ForbiddenError('Your profile is unavailable.', 'PROFILE_UNAVAILABLE');
  const [profile, preferredNames, portraits, sharing] = await Promise.all([
    myProfile(ctx, session),
    myNameHistory(ctx, session, 'preferred_name'),
    portraitHistory(ctx, session),
    sharingIndex(ctx.env.DB, session, access, ctx.clock.now()),
  ]);
  // The global profile's version does not change on a Test-only consent withdrawal.
  const latestSharing = await sharingIndex(ctx.env.DB, session, access, ctx.clock.now());
  const latest = await profilePrivacy(ctx, session);
  if (
    JSON.stringify(sharing) !== JSON.stringify(latestSharing) ||
    latest.status !== 'active' ||
    latest.etag !== profile.etag ||
    latest.etag !== portraits.etag ||
    latest.etag !== (await profileETag(access))
  )
    throw profileChanged();
  return { profile, preferredNames, portraits, sharing };
}
