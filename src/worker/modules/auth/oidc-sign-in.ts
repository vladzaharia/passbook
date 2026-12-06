import { strictEmail } from '../../../shared/email.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { attachWaitingPassesForEmail } from '../holders/service-attach.ts';
import { anyLiveGrant, insertFirstAdminGrant, liveGrantOf } from '../idp/repo-role-grants.ts';
import { ensurePersonalOrg } from '../orgs/personal.ts';
import { getPlatformSettings } from '../settings/service.ts';
import type { PrimaryCheck } from './account-claims.ts';
import {
  auditEmailNotPrimary,
  checkPrimaryOwner,
  createUserForProvenEmail,
  releaseClaimOtherThan,
} from './account-claims.ts';
import { withinCaps, withinDailyCap, withinIpCap, withinSubjectCap } from './magic-caps.ts';
import { issueMagicLink } from './magic-service.ts';
import * as repo from './repo.ts';
import {
  auditIdentityLinked,
  configuredNames,
  isPinnedSubject,
  OIDC_PROVIDER,
  type OidcClaims,
  rolesFromGroups,
  type SignInContext,
  type SignInResult,
  startSession,
} from './service.ts';

/**
 * trustEmail off: an unlinked identity whose email belongs to an account proves the address by
 * mail. The link works only from this browser and links the identity when consumed.
 */
async function sendIdentityProof(
  ctx: ServiceContext,
  ownerId: string | null,
  email: string,
  claims: OidcClaims,
  sign: SignInContext,
  probedOwnerId?: string,
): Promise<never> {
  // The app has no browser to prove the address in: refuse before any mail goes out.
  if (sign.client === 'app')
    throw new ForbiddenError('Link your account in a browser first.', 'NATIVE_LINK_FIRST');
  const conflict = () => new ForbiddenError('Email conflict.', 'EMAIL_CONFLICT');
  if (!sign.bindingHash) throw conflict();
  // Any group member can trigger this mail to any address: cap it per network, per subject and per
  // address, like the public sign-in request.
  if (
    !(await withinIpCap(ctx, sign.ipPrefix)) ||
    !(await withinSubjectCap(ctx, claims.sub)) ||
    !(await withinCaps(ctx, email)) ||
    !(await withinDailyCap(ctx))
  ) {
    ctx.log.warn('auth.magic_throttled', { code: 'MAGIC_THROTTLED', userId: ownerId });
    throw conflict();
  }
  if (probedOwnerId) await auditEmailNotPrimary(ctx, probedOwnerId, false);
  await issueMagicLink(ctx, {
    email,
    purpose: 'sign_in',
    userId: null,
    bindingHash: sign.bindingHash,
    next: sign.next ?? null,
    pendingIdentity: {
      provider: OIDC_PROVIDER,
      subject: claims.sub,
      emailClaim: email,
      emailVerified: claims.emailVerified,
      groups: claims.groups,
    },
  });
  throw new ForbiddenError('Check your email.', 'EMAIL_PROOF_SENT');
}

/** A step-up must come back as the person who started it. The one place to move behind a provider port. */
export const isSameStepUpUser = (recordedUserId: string, resolvedUserId: string | null): boolean =>
  resolvedUserId === recordedUserId;

/** Pocket ID sign-in. Identity is (provider, subject); email only links per `oidc.trustEmail`. */
export async function signInOidc(
  ctx: ServiceContext,
  claims: OidcClaims,
  sign: SignInContext,
): Promise<SignInResult> {
  const db = ctx.env.DB;
  const identity = await repo.findIdentity(db, OIDC_PROVIDER, claims.sub);
  const granted = identity
    ? (await liveGrantOf(db, identity.user_id, 'platform_admin')) !== null
    : false;
  // Bootstrap: with no pin and no live grant for anyone, the admin group alone lets this person in as the first admin.
  const bootstrap =
    !granted &&
    configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS').length === 0 &&
    rolesFromGroups(ctx.env, claims.groups, undefined, claims.sub, true).includes('admin') &&
    !(await anyLiveGrant(db, 'platform_admin'));
  if (
    rolesFromGroups(ctx.env, claims.groups, ctx.log, claims.sub, granted || bootstrap).length === 0
  ) {
    // Group names, not people: what arrived is what an operator needs to fix the mapping.
    ctx.log.warn('auth.oidc_no_access', { code: 'NO_ACCESS', groups: claims.groups.slice(0, 20) });
    throw new ForbiddenError('No access.', 'NO_ACCESS');
  }
  const email = strictEmail(claims.email);
  if (!email) throw new ForbiddenError('The account has no usable email.', 'NO_EMAIL');
  const { 'oidc.trustEmail': setting } = await getPlatformSettings(ctx);
  // The setting is not enough: the provider must also assert that it verified the address.
  const trust = setting && claims.emailVerified === true;

  let user = identity ? await repo.getUser(db, identity.user_id) : null;
  let linkVia: 'trusted_email' | 'new_user' = 'new_user';
  if (sign.stepUpUserId) {
    // Before anything is linked, created or revoked: an unlinked subject counts as the owner of its proven address.
    const resolved =
      user?.id ?? (await repo.findUserByProvenEmail(db, email, { primaryOnly: true }))?.id ?? null;
    if (!isSameStepUpUser(sign.stepUpUserId, resolved))
      throw new ForbiddenError('Different account.', 'STEP_UP_WRONG_ACCOUNT');
  }
  if (!user) {
    // Only a proven address names an owner: a primary email on an account that signs in through a
    // provider may be an unverified claim.
    const owner = await repo.findUserByProvenEmail(db, email, { primaryOnly: true });
    const check: PrimaryCheck = owner
      ? { kind: 'ok' }
      : await checkPrimaryOwner(ctx, email, { trust, mailProven: false });
    if (owner && owner.status !== 'active') {
      throw new ForbiddenError('Account disabled.', 'ACCOUNT_DISABLED');
    }
    // Without trust (setting off, or the provider did not verify the address) nothing is linked or
    // created from the claim: the mail round trip proves the address first, and the account is
    // made or found then.
    if (!trust || check.kind === 'prove')
      await sendIdentityProof(ctx, owner?.id ?? null, email, claims, sign, check.probedOwnerId);
    user = owner ?? (await createUserForProvenEmail(ctx, email, claims.name ?? null, sign));
    linkVia = owner ? 'trusted_email' : 'new_user';
  }
  if (user.status !== 'active') throw new ForbiddenError('Account disabled.', 'ACCOUNT_DISABLED');

  const identityRow = {
    provider: OIDC_PROVIDER,
    subject: claims.sub,
    emailClaim: email,
    emailVerified: claims.emailVerified,
    groups: claims.groups,
    now: ctx.clock.now(),
  };
  if (identity) await repo.updateIdentity(db, identityRow);
  else {
    const linked = await repo.insertIdentity(db, { ...identityRow, userId: user.id });
    if (linked) await auditIdentityLinked(ctx, user.id, linkVia, claims.emailVerified);
  }

  let verified = false;
  if (trust) {
    await releaseClaimOtherThan(ctx, user.id, email);
    const { ownerId } = await repo.addUserEmail(db, email, user.id, 'oidc', ctx.clock.now());
    verified = ownerId === user.id;
    if (verified) await repo.adoptPrimaryEmail(db, user.id, email, 'oidc');
    else ctx.log.warn('auth.oidc_email_conflict', { code: 'OIDC_EMAIL_CONFLICT', userId: user.id });
  } else {
    verified = (await repo.emailsOf(db, user.id)).some((e) => e.email === email);
  }

  let held = granted;
  if (bootstrap) {
    const id = ctx.ids.id();
    held = await insertFirstAdminGrant(db, { id, userId: user.id, now: ctx.clock.now() });
    if (held)
      await recordAudit(ctx, {
        actorType: 'user',
        actorId: user.id,
        action: 'idp.platform_admin_grant',
        targetType: 'user',
        targetId: user.id,
        detail: { source: 'bootstrap' },
      });
  }
  if (!held) held = (await liveGrantOf(db, user.id, 'platform_admin')) !== null;
  const roles = rolesFromGroups(ctx.env, claims.groups, undefined, claims.sub, held);
  if (roles.length === 0) throw new ForbiddenError('No access.', 'NO_ACCESS');
  const result = await startSession(
    ctx,
    user.id,
    roles,
    'oidc',
    claims.name ?? null,
    sign,
    isPinnedSubject(ctx.env, claims.sub),
  );
  // Every platform admin and personal-group holder has one personal org; a failure to make it never fails the sign-in.
  if (roles.includes('admin') || roles.includes('personal'))
    await ensurePersonalOrg(ctx, { userId: user.id, sessionId: result.session.idHash });
  if (claims.emailVerified === true && verified) {
    await attachWaitingPassesForEmail(ctx, user.id, email);
  }
  return result;
}
