import type { PlatformInvitationOrgInput } from '../../../../shared/contracts/platform-invitations.ts';
import { PERSONAL_ORG_COPY } from '../../../../shared/copy/personal-org.ts';
import { PROVISION_COPY } from '../../../../shared/copy/platform-invite.ts';
import { INVITE_PREFIX } from '../../../../shared/invitation-link.ts';
import { DEFAULT_TIME_ZONE } from '../../../../shared/time-zone.ts';
import type { Actor } from '../../../platform/actor.ts';
import { bump } from '../../../platform/counters.ts';
import { first } from '../../../platform/db.ts';
import { entitlementsOf } from '../../../platform/entitlements.ts';
import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../../platform/errors.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { assertNotPreviewOnly } from '../../developer/fence.ts';
import {
  insertInvitation,
  membersLimit,
  revokePendingInvitation,
} from '../../orgs/repo-member-writes.ts';
import { activePrincipal, orgName } from '../../orgs/repo-members.ts';
import { isPersonalOrg } from '../../orgs/repo-personal.ts';
import { assertRolesEntitled } from '../../orgs/role-gate.ts';
import { checkSlug } from '../../orgs/service.ts';
import { orgTakesLinks } from '../../scan/repo-staff-link.ts';
import { localDate, localMidnight } from '../../usage/periods.ts';
import { orgSlugTaken } from './repo-platform.ts';
import type { NewOrgSpec } from './repo-platform-row.ts';

const MINUTE = 60_000;

/** The start of the platform's day (not UTC) that holds `now`: the window of the daily counters. */
export function provisionDayStart(now: number): number {
  const { y, m, d } = localDate(now, DEFAULT_TIME_ZONE);
  return localMidnight(y, m, d, DEFAULT_TIME_ZONE);
}
export const PROVISION_PER_MINUTE = 5;
export const PROVISION_PER_DAY = 20;
/** Sends that make a new org, platform-wide, a day: a ceiling over every sender's own caps. */
export const PROVISION_NEW_ORGS_PER_DAY = 25;

/** What the org choice adds to the new row: a new org's spec, or the paired org invitation's id. */
export interface PreparedOrg {
  newOrg: NewOrgSpec | null;
  orgInvitationId: string | null;
  orgName: string | null;
}

/** Five a minute and twenty a day per creator; each new org also counts against the platform's daily ceiling. */
export async function checkProvisionRate(
  ctx: ServiceContext,
  actor: Actor,
  newOrgs = 0,
): Promise<void> {
  const now = ctx.clock.now();
  const minute = await bump(ctx.env.DB, `provision:min:${actor.rateKey}`, now - (now % MINUTE));
  const day = await bump(ctx.env.DB, `provision:day:${actor.rateKey}`, provisionDayStart(now));
  if (minute > PROVISION_PER_MINUTE || day > PROVISION_PER_DAY) {
    ctx.log.warn('platform_invitation.rate_limited', { code: 'PROVISION_RATE' });
    throw new AppError('PROVISION_RATE', 429, PROVISION_COPY.rate, {
      headers: { 'retry-after': String(day > PROVISION_PER_DAY ? 3600 : 60) },
    });
  }
  if (newOrgs <= 0) return;
  const dayStart = provisionDayStart(now);
  if (
    (await bump(ctx.env.DB, 'provision:neworg:day', dayStart, newOrgs)) > PROVISION_NEW_ORGS_PER_DAY
  ) {
    await bump(ctx.env.DB, 'provision:neworg:day', dayStart, -newOrgs);
    ctx.log.warn('platform_invitation.org_ceiling', { code: 'PROVISION_RATE' });
    throw new AppError('PROVISION_RATE', 429, PROVISION_COPY.rate, {
      headers: { 'retry-after': '3600' },
    });
  }
}

/** Support is a platform grant written at the signed-in accept: alone, nothing would let the person sign in. */
export function assertSupportSignsIn(input: {
  support: boolean;
  developer: boolean;
  org?: unknown;
}) {
  if (input.support && !input.developer && input.org === undefined)
    throw new ValidationError(
      'Support needs developer access or an organization.',
      [{ path: 'support', message: 'Add developer access or an organization.' }],
      'PROVISION_SUPPORT_ALONE',
    );
}

/** An existing org row that links staff and grants no Console Access: no membership, no seat, no console group. */
export const isStaffOnly = (org: PlatformInvitationOrgInput): boolean =>
  org.mode === 'existing' && org.staff && org.roles.length === 0;

/** The staff link's create-time checks, as the accept applies them: a standard org that takes links, `scanning.staff` and a free seat. */
async function assertStaffEligible(ctx: ServiceContext, orgId: string): Promise<void> {
  const db = ctx.env.DB;
  if (!(await orgTakesLinks(db, orgId)))
    throw new ConflictError(PROVISION_COPY.staffNotAvailable, 'PROVISION_STAFF_UNAVAILABLE');
  const limit = (await entitlementsOf(ctx, orgId))['scanning.staff'];
  const used = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL AND practice = 0',
    [orgId],
  );
  if (limit !== null && !(typeof limit === 'number' && (used?.n ?? 0) < limit))
    throw new ConflictError(PROVISION_COPY.staffFull, 'PROVISION_STAFF_FULL');
}

/** The checks on an org choice that need no write. Returns the org's name for an existing one. */
export async function checkProvisionOrg(
  ctx: ServiceContext,
  actor: Actor,
  org: PlatformInvitationOrgInput | undefined,
  /** A row being replaced: its own slug is not a clash. */
  replacing: string | null = null,
): Promise<string | null> {
  if (!org) return null;
  const db = ctx.env.DB;
  if (org.mode === 'new') {
    const taken = await orgSlugTaken(db, org.slug, replacing);
    if (taken) throw new ConflictError(PROVISION_COPY.slugTaken, 'PROVISION_SLUG_TAKEN');
    // The org module's own rule (the reserved personal- namespace), as an org create would apply it.
    await checkSlug(ctx, org.slug);
    return null;
  }
  const found = await orgName(db, org.orgId);
  if (!found) throw new NotFoundError(PROVISION_COPY.orgNotFound, 'PROVISION_ORG_NOT_FOUND');
  if (await isPersonalOrg(db, org.orgId))
    throw new ConflictError(PERSONAL_ORG_COPY.singleMember, 'PROVISION_ORG_PERSONAL');
  if (!actor.userId || !(await activePrincipal(db, actor.userId, org.orgId)))
    throw new NotFoundError(PROVISION_COPY.orgNotFound, 'PROVISION_ORG_NOT_FOUND');
  await assertNotPreviewOnly(db, org.orgId);
  if (org.roles.length > 0) await assertRolesEntitled(ctx, org.orgId, org.roles);
  if (org.staff) await assertStaffEligible(ctx, org.orgId);
  return found.name;
}

/**
 * Writes the paired org invitation for an existing org (an unusable random token: the person joins through the
 * platform invitation), as the creating platform admin acting on that org. Nothing for a new org or none.
 */
export async function prepareProvisionOrg(
  ctx: ServiceContext,
  actor: Actor,
  org: PlatformInvitationOrgInput | undefined,
  email: string,
  orgDisplayName: string | null,
  expires: number,
): Promise<PreparedOrg> {
  if (!org) return { newOrg: null, orgInvitationId: null, orgName: null };
  // Staff only: no org invitation, so no membership is made at accept.
  if (isStaffOnly(org)) return { newOrg: null, orgInvitationId: null, orgName: orgDisplayName };
  if (org.mode === 'new')
    return {
      newOrg: { name: org.name, slug: org.slug, preset: org.preset ?? 'standard' },
      orgInvitationId: null,
      orgName: org.name,
    };
  if (actor.principal.kind !== 'platform') throw new NotFoundError();
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  await insertInvitation(
    ctx,
    { ...actor.principal, orgId: org.orgId },
    [membersLimit(now)],
    {
      id,
      email,
      roles: JSON.stringify(org.roles),
      hash: await sha256Hex(`${INVITE_PREFIX.member}${ctx.ids.token(32)}`),
      now,
      expires,
    },
    {
      orgId: org.orgId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: 'org_invitation.create',
      targetType: 'org_invitation',
      targetId: id,
      detail: { via: 'provision' },
    },
  );
  return { newOrg: null, orgInvitationId: id, orgName: orgDisplayName };
}

/** Ends the paired org invitation of a provision that did not go out. Never throws: it logs. */
export async function undoProvisionOrg(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string | null,
  orgInvitationId: string | null,
): Promise<void> {
  if (!orgInvitationId || !orgId || actor.principal.kind !== 'platform') return;
  try {
    await revokePendingInvitation(
      ctx,
      { ...actor.principal, orgId },
      actor.checks,
      orgInvitationId,
      {
        orgId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: 'org_invitation.revoke',
        targetType: 'org_invitation',
        targetId: orgInvitationId,
        detail: { via: 'provision' },
      },
    );
  } catch (error) {
    ctx.log.error('platform_invitation.compensation_failed', {
      code: 'PROVISION_COMPENSATION_FAILED',
      error,
    });
  }
}
