import type {
  CreatePlatformInvitation,
  PlatformInvitationCreated,
} from '../../../../shared/contracts/platform-invitations.ts';
import { PROVISION_COPY } from '../../../../shared/copy/platform-invite.ts';
import { normalizeEmail } from '../../../../shared/email.ts';
import { INVITE_PATH, INVITE_PREFIX } from '../../../../shared/invitation-link.ts';
import type { Actor } from '../../../platform/actor.ts';
import { baseUrl } from '../../../platform/env.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnavailableError,
  ValidationError,
} from '../../../platform/errors.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { notPending } from '../../access-requests/errors.ts';
import {
  assertRequestPending,
  markInvitedStmts,
  requestBlocked,
  requestStatus,
} from '../../access-requests/links.ts';
import { recordAudit } from '../../audit/service.ts';
import { createEmailBindingMailer } from '../../delivery/mailer.ts';
import { userName } from '../../orgs/repo-members.ts';
import { auditActorOf } from '../actor.ts';
import { liveAdminGrant } from '../repo-platform-admin.ts';
import { platformInvitationEmail } from './platform-email.ts';
import { dto } from './platform-list.ts';
import { platformInviteOf } from './platform-resolve.ts';
import {
  assertLive,
  checkOrgAt,
  detailOf,
  endRow,
  type Issued,
  orgsOfRow,
} from './platform-rows.ts';
import {
  checkProvisionRate,
  isStaffOnly,
  type PreparedOrg,
  prepareProvisionOrg,
  undoProvisionOrg,
} from './provision-org.ts';
import {
  groupNames,
  insertPlatform,
  isGuardAbort,
  openPlatformFor,
  platformById,
  revokePlatform,
  secondOpen,
} from './repo-platform.ts';
import type { MoreOrg, NewOrgSpec } from './repo-platform-row.ts';

const DAY = 24 * 60 * 60 * 1000;
const TTL = 7 * DAY;
const pending = () =>
  new ConflictError(
    'This address already has a pending invitation. Revoke it to send a new one.',
    'PLATFORM_INVITE_PENDING',
  );

/** True when the request guard is what stopped the batch; a failed check never hides the original error. */
async function guardFailed(ctx: ServiceContext, input: Issued, now: number): Promise<boolean> {
  try {
    return await requestBlocked(ctx.env.DB, input.accessRequestId as string, now, {
      email: normalizeEmail(input.email),
    });
  } catch {
    ctx.log.warn('platform_invitation.guard_check_failed', {
      code: 'PROVISION_GUARD_CHECK_FAILED',
    });
    return false;
  }
}

/** Writes the rows and mails the link; a failed mail revokes both rows. The link comes back once. */
async function issue(
  ctx: ServiceContext,
  actor: Actor,
  op: 'create' | 'resend',
  input: Issued,
): Promise<PlatformInvitationCreated> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const secret = `${INVITE_PREFIX.platform}${ctx.ids.token(32)}`;
  const id = ctx.ids.id();
  const prepared: PreparedOrg[] = [];
  const undoAll = async () => {
    for (const [i, o] of input.orgs.entries())
      await undoProvisionOrg(
        ctx,
        actor,
        o.mode === 'existing' ? o.orgId : null,
        prepared[i]?.orgInvitationId ?? null,
      );
  };
  try {
    for (const [i, o] of input.orgs.entries())
      prepared.push(
        await prepareProvisionOrg(
          ctx,
          actor,
          o,
          input.email,
          input.orgNames[i] ?? null,
          now + TTL + DAY,
        ),
      );
  } catch (error) {
    await undoAll();
    throw error;
  }
  // The row's own columns hold the first org that is not staff-only; the others go to `more_orgs`.
  const headAt = input.orgs.findIndex((o) => !isStaffOnly(o));
  const head = headAt >= 0 ? prepared[headAt] : undefined;
  const rest = prepared.flatMap((p, i) => (i === headAt ? [] : [{ p, o: input.orgs[i] }]));
  const more: MoreOrg[] = rest.map(({ p, o }): MoreOrg => {
    if (o?.mode === 'existing')
      return {
        mode: 'existing',
        invitationId: p.orgInvitationId,
        orgId: o.orgId,
        name: p.orgName ?? '',
        roles: o.roles,
        staff: o.staff,
      };
    return { mode: 'new', staff: o?.staff ?? false, ...(p.newOrg as NewOrgSpec) };
  });
  try {
    await insertPlatform(
      ctx,
      {
        id,
        email: input.email,
        hash: await sha256Hex(secret),
        groups: input.groups,
        developer: input.developer,
        personal: input.personal,
        platformAdmin: input.platformAdmin,
        name: input.name,
        orgInvitationId: head?.orgInvitationId ?? null,
        newOrg: head?.newOrg ?? null,
        orgStaff: headAt >= 0 ? (input.orgs[headAt]?.staff ?? false) : false,
        moreOrgs: more,
        createdByUser: actor.userId,
        createdByKey: actor.keyId,
        now,
        expires: now + TTL,
        claimUntil: now + TTL + DAY,
        accessRequestId: input.accessRequestId,
      },
      {
        ...auditActorOf(actor),
        action: op === 'create' ? 'idp.provision' : 'idp.provision_resend',
        targetType: 'platform_invitation',
        targetId: id,
        detail: detailOf(op, input, prepared),
      },
      input.accessRequestId
        ? markInvitedStmts(ctx, {
            requestId: input.accessRequestId,
            invitationId: id,
            email: input.email,
            now,
            actor: auditActorOf(actor),
          })
        : [],
    );
  } catch (error) {
    await undoAll();
    if (await secondOpen(db, input.email, now, error)) throw pending();
    if (input.accessRequestId && isGuardAbort(error) && (await guardFailed(ctx, input, now)))
      throw notPending();
    throw error;
  }
  const shownAt = Math.max(headAt, 0);
  const shown = prepared[shownAt] ? { p: prepared[shownAt], o: input.orgs[shownAt] } : null;
  const link = `${baseUrl(ctx.env)}${INVITE_PATH}#${secret}`;
  try {
    await createEmailBindingMailer(ctx.env).send({
      to: input.email,
      ...platformInvitationEmail({
        link,
        base: baseUrl(ctx.env),
        inviter: actor.userId ? await userName(db, actor.userId) : null,
        name: input.name,
        items: {
          developer: input.developer,
          personal: input.personal,
          platformAdmin: input.platformAdmin,
          groups: input.groups.length,
          org: shown?.p.orgName
            ? {
                mode: shown.o?.mode ?? 'new',
                name: shown.p.orgName,
                roles: shown.o?.mode === 'existing' ? shown.o.roles : [],
              }
            : null,
          moreOrgs: prepared.length > 0 ? prepared.length - 1 : 0,
        },
      }),
    });
  } catch {
    // Provider errors can contain message content, including the secret link, so none is logged.
    ctx.log.error('platform_invitation.send_failed', { code: 'PROVISION_SEND_FAILED' });
    await revokePlatform(db, id, ctx.clock.now());
    await undoAll();
    throw new UnavailableError(PROVISION_COPY.sendFailed, 'PROVISION_SEND_FAILED');
  }
  const row = await platformById(db, id, ctx.clock.now());
  if (!row) throw new NotFoundError();
  return { ...dto(row, now), link };
}

async function assertGroupsKnown(ctx: ServiceContext, groups: readonly string[]): Promise<void> {
  const known = await groupNames(ctx.env.DB, groups);
  if (groups.some((key) => !known.has(key)))
    throw new ValidationError('That group does not exist.', [
      { path: 'groups', message: 'That group does not exist.' },
    ]);
}

/** Only a person holding a live Platform Admin grant invites one; a key or any other caller is refused. */
async function assertMayInviteAdmin(
  ctx: ServiceContext,
  actor: Actor,
  platformAdmin: boolean,
): Promise<void> {
  if (!platformAdmin) return;
  if (actor.userId === null || !(await liveAdminGrant(ctx.env.DB, actor.userId)))
    throw new ForbiddenError('Only a platform admin can invite one.', 'PLATFORM_ADMIN_REQUIRED');
}

export async function createPlatformInvitation(
  ctx: ServiceContext,
  actor: Actor,
  input: CreatePlatformInvitation,
): Promise<PlatformInvitationCreated> {
  // Only a person with a step-up session creates; a key is refused at the route, and again here.
  if (actor.userId === null) throw new ForbiddenError('Sign in as a person.', 'PERSON_REQUIRED');
  await assertMayInviteAdmin(ctx, actor, input.platformAdmin);
  // Platform Admin implies developer access, which the person signs in with to accept.
  const developer = input.developer || input.platformAdmin;
  await assertLive(ctx, { developer, org: input.orgs.some((o) => !isStaffOnly(o)) });
  await assertGroupsKnown(ctx, input.groups);
  const orgNames: (string | null)[] = [];
  for (const [i, o] of input.orgs.entries()) orgNames.push(await checkOrgAt(ctx, actor, o, i));
  if (input.accessRequestId) await assertRequestPending(ctx, input.accessRequestId, input.email);
  if (await openPlatformFor(ctx.env.DB, input.email, ctx.clock.now())) throw pending();
  await checkProvisionRate(ctx, actor, input.orgs.filter((o) => o.mode === 'new').length);
  return issue(ctx, actor, 'create', {
    email: input.email,
    name: input.name ?? null,
    groups: input.groups,
    developer,
    personal: input.personal,
    platformAdmin: input.platformAdmin,
    orgs: input.orgs,
    orgNames,
    accessRequestId: input.accessRequestId ?? null,
  });
}

/** A new secret on a new row; the old row is revoked (rows are immutable). Pending and expired invitations only. */
export async function resendPlatformInvitation(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<PlatformInvitationCreated> {
  if (actor.userId === null) throw new ForbiddenError('Sign in as a person.', 'PERSON_REQUIRED');
  const old = await platformById(ctx.env.DB, id, ctx.clock.now());
  if (!old) throw new NotFoundError();
  const invite = platformInviteOf(old, ctx.clock.now());
  if (!invite || invite.state === 'accepted' || invite.state === 'revoked')
    throw new ConflictError('This invitation has ended.', 'PLATFORM_INVITE_CONFLICT');
  await assertMayInviteAdmin(ctx, actor, invite.platformAdmin);
  const orgs = orgsOfRow(old);
  await assertLive(ctx, {
    developer: invite.developer,
    org: orgs.some((o) => !isStaffOnly(o)),
  });
  // Every check runs before the old row ends, so a refusal leaves it as it was.
  const orgNames: (string | null)[] = [];
  for (const [i, o] of orgs.entries()) orgNames.push(await checkOrgAt(ctx, actor, o, i, id));
  await checkProvisionRate(ctx, actor);
  // A request that was deleted is no link; one that cannot take the invitation refuses before the old row ends.
  let accessRequestId = old.access_request_id;
  if (accessRequestId) {
    if ((await requestStatus(ctx.env.DB, accessRequestId)) === null) accessRequestId = null;
    else if (
      await requestBlocked(ctx.env.DB, accessRequestId, ctx.clock.now(), {
        except: old.id,
        email: normalizeEmail(old.email),
      })
    )
      throw notPending();
  }
  if (!(await endRow(ctx, actor, old)))
    throw new ConflictError('This invitation has ended.', 'PLATFORM_INVITE_CONFLICT');
  return issue(ctx, actor, 'resend', {
    email: old.email,
    name: old.name,
    groups: invite.groups,
    developer: invite.developer,
    personal: invite.personal,
    platformAdmin: invite.platformAdmin,
    orgs,
    orgNames,
    accessRequestId,
  });
}

export async function revokePlatformInvitation(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<void> {
  const row = await platformById(ctx.env.DB, id, ctx.clock.now());
  if (!row) throw new NotFoundError();
  if (!(await endRow(ctx, actor, row)))
    throw new ConflictError('This invitation has ended.', 'PLATFORM_INVITE_CONFLICT');
  await recordAudit(ctx, {
    ...auditActorOf(actor),
    action: 'idp.provision_revoke',
    targetType: 'platform_invitation',
    targetId: id,
    detail: { op: 'revoke' },
  });
}
