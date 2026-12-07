import { parseFlexibleBool, type ScimUserBodySchema } from '../../../shared/contracts/org-scim.ts';
import { strictEmail } from '../../../shared/email.ts';
import type { ScimCaller } from '../../jobs/scim-ingress.ts';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { z } from 'zod';
import { INVITE_PREFIX } from '../../../shared/invitation-link.ts';
import { endCliTokensOf } from '../workbench/cli-revoke.ts';
import { endMembership, inviteUnmailed, uninvite } from './repo-grants.ts';
import * as repo from './repo.ts';

const DEFAULT_ROLES = JSON.stringify(['viewer']);
const INVITE_LIFETIME = 90 * 24 * 60 * 60 * 1000;

const audit = (orgId: string, action: string, targetType: string, targetId: string) => ({
  orgId,
  actorType: 'system' as const,
  action,
  targetType,
  targetId,
  detail: { via: 'scim' },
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
      expires: now + INVITE_LIFETIME,
    },
    audit(caller.orgId, 'org_invitation.create', 'org_invitation', id),
  );
}

/** Makes the person invited (or keeps them a member): never changes the roles of someone who already is one. */
async function ensureInvited(ctx: ServiceContext, caller: ScimCaller, email: string) {
  const db = ctx.env.DB;
  const user = await repo.userByEmail(db, email);
  const member = user ? await repo.activeMembershipOf(db, caller.orgId, user.id) : null;
  if (!member && !(await repo.pendingInvitationId(db, caller.orgId, email, ctx.clock.now())))
    await invite(ctx, caller, email);
  return user?.id ?? null;
}

/**
 * Takes the person out of the org: membership, pending invitation, and the CLI tokens they hold for it.
 * Revocation wiring waits on R2a: the person's org sign-on sessions are not ended here yet.
 */
async function removePerson(ctx: ServiceContext, caller: ScimCaller, email: string): Promise<void> {
  const db = ctx.env.DB;
  const user = await repo.userByEmail(db, email);
  const member = user ? await repo.activeMembershipOf(db, caller.orgId, user.id) : null;
  if (member) {
    try {
      await endMembership(
        ctx,
        caller,
        member.id,
        audit(caller.orgId, 'org_membership.revoke', 'org_membership', member.id),
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'LAST_ORG_ADMIN')
        throw new ConflictError(
          'This is the last org admin. Make someone else an org admin first.',
          'LAST_ORG_ADMIN',
        );
      throw error;
    }
  }
  const pending = await repo.pendingInvitationId(db, caller.orgId, email, ctx.clock.now());
  if (pending)
    await uninvite(
      ctx,
      caller,
      pending.id,
      audit(caller.orgId, 'org_invitation.revoke', 'org_invitation', pending.id),
    );
  if (user) await endCliTokensOf(ctx, { userId: user.id, orgId: caller.orgId }, 'membership_ended');
}

function emailOf(body: z.infer<typeof ScimUserBodySchema>): string {
  const primary = body.emails?.find((e) => e.primary)?.value ?? body.emails?.[0]?.value;
  const email = strictEmail(primary ?? body.userName) ?? strictEmail(body.userName);
  if (!email) throw new ValidationError('userName must be an email address.');
  return email;
}

export async function createUser(
  ctx: ServiceContext,
  caller: ScimCaller,
  body: z.infer<typeof ScimUserBodySchema>,
): Promise<repo.LinkRow> {
  const email = emailOf(body);
  if (await repo.userLinkByEmail(ctx.env.DB, caller.orgId, email))
    throw new ConflictError('A user with this userName exists.', 'SCIM_UNIQUENESS');
  const userId = body.active ? await ensureInvited(ctx, caller, email) : null;
  const now = ctx.clock.now();
  const link: repo.LinkRow = {
    org_id: caller.orgId,
    scim_id: ctx.ids.id(),
    kind: 'user',
    external_id: body.externalId ?? null,
    email,
    display_name: body.displayName ?? null,
    user_id: userId,
    active: body.active ? 1 : 0,
    members: '[]',
    created_at: now,
    updated_at: now,
  };
  await repo.insertLink(ctx.env.DB, link);
  return link;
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
