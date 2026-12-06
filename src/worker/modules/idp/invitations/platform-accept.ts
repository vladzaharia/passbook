import { PROVISION_COPY } from '../../../../shared/copy/platform-invite.ts';
import { INVITE_PREFIX } from '../../../../shared/invitation-link.ts';
import { platformAdminGrantedEmail } from '../../../email/platform-admin-granted.ts';
import { baseUrl } from '../../../platform/env.ts';
import { AppError, ConflictError } from '../../../platform/errors.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { userName } from '../../orgs/repo-members.ts';
import { mailAdmins } from '../admin-mail.ts';
import { idpClient } from '../client.ts';
import { idpCodeOf } from '../errors.ts';
import { markDirty } from '../repo-dirty.ts';
import { claimsOfInvitation, insertClaim } from '../repo-invite-claims.ts';
import {
  emailOfUser,
  liveAdminGrant,
  markGroup,
  owedGroupRemoval,
} from '../repo-platform-admin.ts';
import type { Target } from '../types.ts';
import { ledgerOfPlatform, platformSignInRoles, platformTargets } from './platform-groups.ts';
import type { PlatformInvite } from './platform-resolve.ts';
import { INVITE_REASON } from './reasons.ts';
import { freeSlugSuffix, keyOwner, widenPlatformWindow } from './repo-platform.ts';
import { moreOrgsOf, type NewOrgSpec } from './repo-platform-row.ts';
import { acceptPlatform } from './repo-provision-accept.ts';
import { type AcceptOrg, slugRaced } from './repo-provision-open.ts';
import { withdrawSetups } from './withdraw.ts';

const DAY = 24 * 60 * 60 * 1000;
const CLAIM_CAP = 3;

export const platformChanged = () =>
  new ConflictError('The request could not be completed.', 'INVITATION_CONFLICT');

/** Who the platform grants are by: the inviter, a key's owner, or the person accepting when neither is a user. */
async function grantedByOf(
  ctx: ServiceContext,
  invite: PlatformInvite,
  fallback: string | null,
): Promise<string | null> {
  const { created_by_user: user, created_by_key: key } = invite.row;
  if (user) return user;
  if (key) return (await keyOwner(ctx.env.DB, key)) ?? fallback;
  return fallback;
}

const SLUG_TRIES = 3;

/** An unusable PIN hash: the staff row signs nobody in until a PIN is set. The name is never the address. */
const staffLinkOf = (ctx: ServiceContext, name: string, staff: boolean) =>
  staff ? { id: ctx.ids.id(), name, pinHash: `!${ctx.ids.token(16)}` } : null;

const STAFF_NAME_FALLBACK = 'Staff';

/** The orgs the accept joins or makes, the first first; a new org takes its slug, or the first free `slug-N` (N from 2). */
async function orgsOf(
  ctx: ServiceContext,
  invite: PlatformInvite,
  from: number,
  staffName: string,
): Promise<AcceptOrg[]> {
  const { row } = invite;
  const out: AcceptOrg[] = [];
  const newOrg = async (spec: NewOrgSpec, staff: boolean): Promise<AcceptOrg> => {
    const suffix = await freeSlugSuffix(ctx.env.DB, spec.slug, from);
    if (suffix === null) throw new ConflictError(PROVISION_COPY.slugTaken, 'PROVISION_SLUG_TAKEN');
    return {
      mode: 'new',
      orgId: ctx.ids.id(),
      slug: suffix === 0 ? spec.slug : `${spec.slug}-${suffix}`,
      name: spec.name,
      preset: spec.preset,
      invitationId: ctx.ids.id(),
      tokenHash: await sha256Hex(`${INVITE_PREFIX.member}${ctx.ids.token(32)}`),
      suffix,
      membershipId: ctx.ids.id(),
      staff: staffLinkOf(ctx, staffName, staff),
    };
  };
  if (row.org_invitation_id !== null) {
    if (!row.org_invitation_org) throw platformChanged();
    out.push({
      mode: 'existing',
      orgId: row.org_invitation_org,
      invitationId: row.org_invitation_id,
      membershipId: ctx.ids.id(),
      staff: staffLinkOf(ctx, staffName, row.org_staff === 1),
    });
  } else if (row.new_org !== null) {
    out.push(await newOrg(JSON.parse(row.new_org) as NewOrgSpec, row.org_staff === 1));
  }
  for (const o of moreOrgsOf(row))
    out.push(
      o.mode === 'existing'
        ? {
            mode: 'existing',
            orgId: o.orgId,
            invitationId: o.invitationId,
            membershipId: o.invitationId === null ? null : ctx.ids.id(),
            staff: staffLinkOf(ctx, staffName, o.staff),
          }
        : await newOrg(o, o.staff),
    );
  return out;
}

/**
 * Records the acceptance for a proven Polaris ID account, then takes back what nobody keeps: the invitation's unused
 * signup tokens are withdrawn, and the accounts its tokens made or that claimed it are marked dirty, so the drain
 * keeps the acceptor (a group row, grant or membership is the reason now) and removes the rest. `userId` is the
 * signed-in person, needed for developer, support and an org; null for the mailbox-only paths. A new org's slug taken
 * since the choice moves to the next suffix.
 */
export async function acceptPlatformSubject(
  ctx: ServiceContext,
  invite: PlatformInvite,
  subject: string,
  userId: string | null,
  proven: readonly string[] = [],
): Promise<void> {
  const { row } = invite;
  const grantedBy = await grantedByOf(ctx, invite, userId);
  if (platformSignInRoles(invite).length > 0 && !userId) throw platformChanged();
  const adminGrantId = ctx.ids.id();
  const staffName =
    (userId && (await userName(ctx.env.DB, userId))) || row.name || STAFF_NAME_FALLBACK;
  let landed = false;
  for (let attempt = 0, from = 0; attempt < SLUG_TRIES && !landed; attempt++) {
    const orgs = await orgsOf(ctx, invite, from, staffName);
    try {
      landed = await acceptPlatform(ctx, {
        id: row.id,
        subject,
        userId,
        email: row.email,
        groups: invite.groups,
        developer: invite.developer,
        support: row.support === 1,
        personal: invite.personal,
        platformAdmin: invite.platformAdmin,
        orgs,
        grantedBy: grantedBy ?? '',
        memberIds: invite.groups.map(() => ctx.ids.id()),
        grantId: ctx.ids.id(),
        supportGrantId: ctx.ids.id(),
        personalGrantId: ctx.ids.id(),
        adminGrantId,
        now: ctx.clock.now(),
      });
      break;
    } catch (error) {
      const made = orgs.filter((o) => o.mode === 'new');
      if (!(made.length > 0 && slugRaced(error))) throw error;
      ctx.log.warn('platform_invitation.slug_raced', { code: 'PROVISION_SLUG_TAKEN' });
      from = Math.max(...made.map((o) => (o.mode === 'new' ? o.suffix : 0))) + 1;
    }
  }
  if (!landed) throw platformChanged();
  if (invite.platformAdmin && userId)
    await joinAdminGroup(ctx, invite, subject, userId, adminGrantId);
  await withdrawSetups(ctx, 'platform', row.id, INVITE_REASON.accepted);
  const claimed = (await claimsOfInvitation(ctx.env.DB, { platform: row.id })).map(
    (c) => c.subject,
  );
  for (const who of new Set([subject, ...proven, ...claimed])) await markDirty(ctx.env.DB, who);
}

/**
 * The Polaris ID admin group for a person just made a platform admin, and the notice to every admin. The accepting
 * person is the actor (the binding takes a person only); a failed add leaves the grant unmarked, so an admin
 * completes it with the repeatable grant, and the roles follow from the grant through the drain.
 */
async function joinAdminGroup(
  ctx: ServiceContext,
  invite: PlatformInvite,
  subject: string,
  userId: string,
  adminGrantId: string,
): Promise<void> {
  const db = ctx.env.DB;
  const grant = await liveAdminGrant(db, userId);
  // No grant of this accept (the person was already an admin, or the fence closed): nothing was granted to announce.
  if (grant?.id !== adminGrantId) return;
  try {
    const rpc = idpClient(ctx.env, ctx.log);
    // The same preconditions as the grant route: a binding that cannot change admins, or a removal still owed.
    if (
      !(await rpc.health()).features.protectedMembers ||
      (await owedGroupRemoval(db, userId)).length > 0
    ) {
      ctx.log.warn('platform_invitation.admin_group', { code: 'IDP_ADMIN_PENDING' });
      return await announce(ctx, invite);
    }
    const result = await rpc.setProtectedMember(subject, 'platform_admin', true, {
      ref: `platform_admin_invite-${invite.row.id}`,
      reason: 'platform_admin_invite',
      actor: { kind: 'user', id: userId },
    });
    if (!result.dryRun && result.result === 'added') await markGroup(db, grant.id, 'added');
  } catch (error) {
    ctx.log.warn('platform_invitation.admin_group', {
      code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE',
    });
  }
  await announce(ctx, invite);
}

async function announce(ctx: ServiceContext, invite: PlatformInvite): Promise<void> {
  const db = ctx.env.DB;
  const by = invite.row.created_by_user ? await emailOfUser(db, invite.row.created_by_user) : null;
  await mailAdmins(
    ctx,
    platformAdminGrantedEmail(baseUrl(ctx.env), invite.row.email, by ?? invite.row.email),
  );
}

/** Puts the invitation's groups on an account whose address matched the invited one; repeating it changes nothing. */
export async function grantPlatformGroups(
  ctx: ServiceContext,
  invite: PlatformInvite,
  subject: string,
  targets: Target[] = platformTargets(invite),
): Promise<void> {
  await idpClient(ctx.env, ctx.log).apply(
    subject,
    { add: targets },
    ledgerOfPlatform(invite, INVITE_REASON.claim),
  );
}

/**
 * Gives an existing Polaris ID account what the invitation carries, at once, and records why (a claim row the sweep
 * settles if nobody accepts in time). Repeating it for the same account changes nothing.
 */
export async function claimPlatformAccount(
  ctx: ServiceContext,
  invite: PlatformInvite,
  subject: string,
  targets: Target[] = platformTargets(invite),
): Promise<void> {
  const db = ctx.env.DB;
  const { row } = invite;
  const claims = await claimsOfInvitation(db, { platform: row.id });
  const known = claims.some((c) => c.subject === subject);
  if (claims.length >= CLAIM_CAP && !known)
    throw new AppError(
      'INVITATION_CLAIM_CAPPED',
      429,
      'Too many accounts tried this invitation. Ask for a new invitation.',
    );
  if (!known) {
    const until = Math.max(row.claim_until, ctx.clock.now() + DAY);
    await widenPlatformWindow(db, row.id, until);
    await insertClaim(db, {
      id: ctx.ids.id(),
      parent: { platform: row.id },
      subject,
      now: ctx.clock.now(),
      claimUntil: until,
    });
  }
  await grantPlatformGroups(ctx, invite, subject, targets);
}
