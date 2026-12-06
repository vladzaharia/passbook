import type {
  CreatePlatformInvitation,
  PlatformInvitationCreated,
  PlatformInvitationOrgInput,
} from '../../../../shared/contracts/platform-invitations.ts';
import { PROVISION_COPY } from '../../../../shared/copy/platform-invite.ts';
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
import { recordAudit } from '../../audit/service.ts';
import { createEmailBindingMailer } from '../../delivery/mailer.ts';
import { idpReady } from '../../dev-access/availability.ts';
import { userName } from '../../orgs/repo-members.ts';
import { auditActorOf } from '../actor.ts';
import { idpClient, idpConfigured } from '../client.ts';
import { liveAdminGrant } from '../repo-platform-admin.ts';
import { platformInvitationEmail } from './platform-email.ts';
import { dto } from './platform-list.ts';
import { platformInviteOf } from './platform-resolve.ts';
import {
  assertSupportSignsIn,
  checkProvisionOrg,
  checkProvisionRate,
  type PreparedOrg,
  prepareProvisionOrg,
  undoProvisionOrg,
} from './provision-org.ts';
import {
  groupNames,
  insertPlatform,
  openPlatformFor,
  type PlatformRow,
  platformById,
  revokePlatform,
  secondOpen,
} from './repo-platform.ts';
import { type MoreOrg, moreOrgsOf, type NewOrgSpec, platformOrg } from './repo-platform-row.ts';
import { withdrawSetups } from './withdraw.ts';

const DAY = 24 * 60 * 60 * 1000;
const TTL = 7 * DAY;
const pending = () =>
  new ConflictError(
    'This address already has a pending invitation. Revoke it to send a new one.',
    'PLATFORM_INVITE_PENDING',
  );

/** Polaris ID changes are refused in dry run, and unless it is reachable, healthy and has the groups sign-in reads. */
async function assertLive(
  ctx: ServiceContext,
  needs: { developer: boolean; org: boolean },
): Promise<void> {
  if (
    await idpReady(ctx, [
      ...(needs.developer ? ['developer' as const] : []),
      ...(needs.org ? ['console' as const] : []),
    ])
  )
    return;
  const dry =
    idpConfigured(ctx.env) &&
    (await idpClient(ctx.env, ctx.log)
      .health()
      .then((h) => h.mode === 'dry_run')
      .catch(() => false));
  throw dry
    ? new ConflictError('Polaris ID changes are in dry run.', 'IDP_DRY_RUN')
    : new UnavailableError(
        'Polaris ID is not reachable. Try again in a few minutes.',
        'IDP_UNAVAILABLE',
      );
}

interface Issued {
  email: string;
  name: string | null;
  groups: readonly string[];
  developer: boolean;
  support: boolean;
  personal: boolean;
  platformAdmin: boolean;
  orgs: readonly PlatformInvitationOrgInput[];
  /** Each existing org's name, from the checks (null for a new org). */
  orgNames: readonly (string | null)[];
}

/** The audit detail: what was granted, never the address. */
function detailOf(op: string, input: Issued, prepared: readonly PreparedOrg[]) {
  return {
    op,
    groups: input.groups.length,
    developer: input.developer,
    ...(input.support && { support: true }),
    ...(input.personal && { personal: true }),
    ...(input.platformAdmin && { platformAdmin: true }),
    ...(input.orgs.length > 0 && {
      orgs: input.orgs.map((o, i) => ({
        org: o.mode,
        ...(o.staff && { staff: true }),
        ...(o.mode === 'existing'
          ? { orgId: o.orgId, roles: o.roles }
          : { preset: prepared[i]?.newOrg?.preset }),
      })),
    }),
  };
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
  const [head, ...rest] = prepared;
  const more: MoreOrg[] = rest.map((p, i): MoreOrg => {
    const o = input.orgs[i + 1];
    if (o?.mode === 'existing')
      return {
        mode: 'existing',
        invitationId: p.orgInvitationId ?? '',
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
        support: input.support,
        orgInvitationId: head?.orgInvitationId ?? null,
        newOrg: head?.newOrg ?? null,
        orgStaff: input.orgs[0]?.staff ?? false,
        moreOrgs: more,
        createdByUser: actor.userId,
        createdByKey: actor.keyId,
        now,
        expires: now + TTL,
        claimUntil: now + TTL + DAY,
      },
      {
        ...auditActorOf(actor),
        action: op === 'create' ? 'idp.provision' : 'idp.provision_resend',
        targetType: 'platform_invitation',
        targetId: id,
        detail: detailOf(op, input, prepared),
      },
    );
  } catch (error) {
    await undoAll();
    throw (await secondOpen(db, input.email, now, error)) ? pending() : error;
  }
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
          support: input.support,
          personal: input.personal,
          platformAdmin: input.platformAdmin,
          groups: input.groups.length,
          org: head?.orgName
            ? {
                mode: input.orgs[0]?.mode ?? 'new',
                name: head.orgName,
                roles: input.orgs[0]?.mode === 'existing' ? input.orgs[0].roles : [],
              }
            : null,
          moreOrgs: rest.length,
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
  assertSupportSignsIn({ ...input, developer, org: input.orgs[0] });
  await assertLive(ctx, { developer, org: input.orgs.length > 0 });
  await assertGroupsKnown(ctx, input.groups);
  const orgNames: (string | null)[] = [];
  for (const o of input.orgs) orgNames.push(await checkProvisionOrg(ctx, actor, o));
  if (await openPlatformFor(ctx.env.DB, input.email, ctx.clock.now())) throw pending();
  await checkProvisionRate(
    ctx,
    actor,
    input.orgs.some((o) => o.mode === 'new'),
  );
  return issue(ctx, actor, 'create', {
    email: input.email,
    name: input.name ?? null,
    groups: input.groups,
    developer,
    support: input.support,
    personal: input.personal,
    platformAdmin: input.platformAdmin,
    orgs: input.orgs,
    orgNames,
  });
}

/** The org choices a stored row stands for, to check and write again. */
function orgsOfRow(row: PlatformRow): PlatformInvitationOrgInput[] {
  const org = platformOrg(row);
  if (!org) return [];
  const spec = JSON.parse(row.new_org ?? '{}') as NewOrgSpec;
  const first: PlatformInvitationOrgInput =
    org.mode === 'existing' && org.id
      ? { mode: 'existing', orgId: org.id, roles: org.roles, staff: org.staff }
      : {
          mode: 'new',
          name: spec.name,
          slug: spec.slug,
          preset: spec.preset as never,
          staff: org.staff,
        };
  return [
    first,
    ...moreOrgsOf(row).map(
      (o): PlatformInvitationOrgInput =>
        o.mode === 'existing'
          ? { mode: 'existing', orgId: o.orgId, roles: o.roles, staff: o.staff }
          : { mode: 'new', name: o.name, slug: o.slug, preset: o.preset as never, staff: o.staff },
    ),
  ];
}

/** Ends the row and its paired org invitation, and withdraws its setups. True when the row was open. */
async function endRow(ctx: ServiceContext, actor: Actor, row: PlatformRow): Promise<boolean> {
  if (!(await revokePlatform(ctx.env.DB, row.id, ctx.clock.now()))) return false;
  await undoProvisionOrg(ctx, actor, row.org_invitation_org, row.org_invitation_id);
  for (const o of moreOrgsOf(row))
    if (o.mode === 'existing') await undoProvisionOrg(ctx, actor, o.orgId, o.invitationId);
  await withdrawSetups(ctx, 'platform', row.id);
  return true;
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
  await assertLive(ctx, { developer: invite.developer, org: orgs.length > 0 });
  // Every check runs before the old row ends, so a refusal leaves it as it was.
  const orgNames: (string | null)[] = [];
  for (const o of orgs) orgNames.push(await checkProvisionOrg(ctx, actor, o, id));
  await checkProvisionRate(ctx, actor);
  if (!(await endRow(ctx, actor, old)))
    throw new ConflictError('This invitation has ended.', 'PLATFORM_INVITE_CONFLICT');
  return issue(ctx, actor, 'resend', {
    email: old.email,
    name: old.name,
    groups: invite.groups,
    developer: invite.developer,
    support: old.support === 1,
    personal: invite.personal,
    platformAdmin: invite.platformAdmin,
    orgs,
    orgNames,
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
