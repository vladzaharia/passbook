import type { z } from 'zod';
import { parseFlexibleBool, type ScimUserBodySchema } from '../../../shared/contracts/org-scim.ts';
import { strictEmail } from '../../../shared/email.ts';
import { INVITE_PREFIX } from '../../../shared/invitation-link.ts';
import type { ScimCaller } from '../../jobs/scim-ingress.ts';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { INVITATION_TTL } from '../orgs/membership-service.ts';
import { endCliTokensOf } from '../workbench/cli-revoke.ts';
import * as repo from './repo.ts';
import { endMembership, inviteUnmailed, uninvite } from './repo-grants.ts';

const DEFAULT_ROLES = JSON.stringify(['read_only']);

const audit = (caller: ScimCaller, action: string, targetType: string, targetId: string) => ({
  orgId: caller.orgId,
  actorType: 'system' as const,
  action,
  targetType,
  targetId,
  detail: { via: 'scim', tokenId: caller.tokenId },
});

async function invite(ctx: ServiceContext, caller: ScimCaller, email: string): Promise<void> {
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  await inviteUnmailed(
    ctx,
    caller,
    {
      id,
      email,
      roles: DEFAULT_ROLES,
      hash: await sha256Hex(`${INVITE_PREFIX.member}${ctx.ids.token(32)}`),
      now,
      expires: now + INVITATION_TTL,
    },
    audit(caller, 'org_invitation.create', 'org_invitation', id),
  );
}

/** Makes the person invited (or keeps them a member): never changes the roles of someone who already is one. */
async function ensureInvited(ctx: ServiceContext, caller: ScimCaller, email: string) {
  const db = ctx.env.DB;
  const user = await repo.userByEmail(db, email);
  const member = user ? await repo.activeMembershipOf(db, caller.orgId, user.id) : null;
  const pending = member
    ? []
    : await repo.pendingInvitationIds(db, caller.orgId, email, ctx.clock.now());
  if (!member && pending.length === 0) await invite(ctx, caller, email);
  const existing = member
    ? { type: 'org_membership', id: member.id }
    : pending[0]
      ? { type: 'org_invitation', id: pending[0].id }
      : null;
  return { userId: user?.id ?? null, existing };
}

/**
 * Takes the person out of the org: membership, pending invitation, and the CLI tokens they hold for it.
 * Callers hold the org's own link for this address (created or linked by the directory), and never an org admin: a refusal is audited and leaves them be.
 * Revocation wiring waits on R2a: the person's org sign-on sessions are not ended here yet.
 */
async function removePerson(ctx: ServiceContext, caller: ScimCaller, email: string): Promise<void> {
  const db = ctx.env.DB;
  const member = await repo.memberByEmail(db, caller.orgId, email);
  if (member) {
    // The grant repeats this check, so a promotion after this read still stops the revoke.
    if ((JSON.parse(member.roles) as string[]).includes('org_admin')) {
      await recordAudit(
        ctx,
        audit(caller, 'org_membership.scim_refused', 'org_membership', member.id),
      );
      throw new ConflictError(
        'This member is an org admin. Remove them in the Console.',
        'SCIM_PROTECTED_MEMBER',
      );
    }
    await endMembership(
      ctx,
      caller,
      member.id,
      audit(caller, 'org_membership.revoke', 'org_membership', member.id),
    );
  }
  for (const pending of await repo.pendingInvitationIds(db, caller.orgId, email, ctx.clock.now()))
    await uninvite(
      ctx,
      caller,
      pending.id,
      audit(caller, 'org_invitation.revoke', 'org_invitation', pending.id),
    );
  if (member)
    await endCliTokensOf(ctx, { userId: member.user_id, orgId: caller.orgId }, 'membership_ended');
}

function emailOf(body: z.infer<typeof ScimUserBodySchema>): string {
  const primary = body.emails?.find((e) => e.primary)?.value ?? body.emails?.[0]?.value;
  const email = strictEmail(primary ?? body.userName) ?? strictEmail(body.userName);
  if (!email) throw new BadRequestError('userName must be an email address.', 'SCIM_INVALID');
  return email;
}

export async function createUser(
  ctx: ServiceContext,
  caller: ScimCaller,
  body: z.infer<typeof ScimUserBodySchema>,
): Promise<repo.LinkRow> {
  const email = emailOf(body);
  const now = ctx.clock.now();
  const link: repo.LinkRow = {
    org_id: caller.orgId,
    scim_id: ctx.ids.id(),
    kind: 'user',
    external_id: body.externalId ?? null,
    email,
    display_name: body.displayName ?? null,
    user_id: null,
    active: body.active ? 1 : 0,
    members: '[]',
    created_at: now,
    updated_at: now,
  };
  // The unique index decides a race: only the create that wins the row goes on to invite.
  if (!(await repo.insertLink(ctx.env.DB, link)))
    throw new ConflictError('A user with this userName exists.', 'SCIM_UNIQUENESS');
  if (!body.active) return link;
  try {
    const { userId, existing } = await ensureInvited(ctx, caller, email);
    if (existing)
      await recordAudit(ctx, audit(caller, 'org_scim_link.match', existing.type, existing.id));
    if (userId)
      await repo.updateLink(ctx.env.DB, caller.orgId, link.scim_id, { user_id: userId }, now);
    return { ...link, user_id: userId };
  } catch (error) {
    await repo.deleteLink(ctx.env.DB, caller.orgId, link.scim_id);
    throw error;
  }
}

export async function userOf(ctx: ServiceContext, caller: ScimCaller, id: string) {
  const link = await repo.linkById(ctx.env.DB, caller.orgId, 'user', id);
  if (!link) throw new NotFoundError('User not found.', 'SCIM_NOT_FOUND');
  return link;
}

async function setActive(ctx: ServiceContext, caller: ScimCaller, link: repo.LinkRow, on: boolean) {
  const email = link.email ?? '';
  if (on) await ensureInvited(ctx, caller, email);
  else await removePerson(ctx, caller, email);
  await repo.updateLink(
    ctx.env.DB,
    caller.orgId,
    link.scim_id,
    { active: on ? 1 : 0 },
    ctx.clock.now(),
  );
}

/** Reads `active` and `displayName` from the operations; every other attribute is ignored. */
export async function patchUser(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  operations: readonly { op: string; path?: string | undefined; value?: unknown }[],
): Promise<repo.LinkRow> {
  const link = await userOf(ctx, caller, id);
  let active: boolean | null = null;
  let displayName: string | undefined;
  for (const o of operations) {
    if (o.op !== 'replace' && o.op !== 'add') continue;
    const values: Record<string, unknown> =
      o.path === undefined && o.value && typeof o.value === 'object'
        ? (o.value as Record<string, unknown>)
        : o.path
          ? { [o.path]: o.value }
          : {};
    if ('active' in values) active = parseFlexibleBool(values.active) ?? active;
    if (typeof values.displayName === 'string') displayName = values.displayName.slice(0, 200);
  }
  if (displayName !== undefined)
    await repo.updateLink(
      ctx.env.DB,
      caller.orgId,
      id,
      { display_name: displayName },
      ctx.clock.now(),
    );
  if (active !== null && active !== (link.active === 1)) await setActive(ctx, caller, link, active);
  return userOf(ctx, caller, id);
}

export async function replaceUser(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  body: z.infer<typeof ScimUserBodySchema>,
): Promise<repo.LinkRow> {
  const link = await userOf(ctx, caller, id);
  if (emailOf(body) !== link.email)
    throw new ValidationError('userName cannot change.', [], 'SCIM_IMMUTABLE');
  return patchUser(ctx, caller, id, [
    { op: 'replace', value: { active: body.active, displayName: body.displayName ?? '' } },
  ]);
}

export async function deleteUser(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
): Promise<void> {
  const link = await userOf(ctx, caller, id);
  await removePerson(ctx, caller, link.email ?? '');
  await repo.deleteLink(ctx.env.DB, caller.orgId, id);
}
