import type { z } from 'zod';
import type {
  ResetBadgePinResponseSchema,
  StaffBadgeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { badgeOnboardingState } from './badge-onboarding.ts';
import { audited } from './repo-admin-grant.ts';
import { addBadgePinClear, getBadgePin } from './repo-badge-pin.ts';
import { addSetupCodesClear, countSetupCodes } from './repo-badge-setup.ts';
import type { ScanStaffRow } from './repo-staff.ts';
import { badgeTags } from './repo-staff-badge-admin.ts';
import {
  addStaffBadgeEnd,
  findStaffBadge,
  listStaffBadges,
  type StaffBadgeRow,
} from './repo-staff-badges.ts';
import { staffTarget } from './staff-admin.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';

export type StaffBadge = z.infer<typeof StaffBadgeSchema>;
export type Session = Extract<TenantPassWrite, { kind: 'session' }>;

const CHANGED = {
  config: 'SCAN_STAFF_CHANGED',
  lineage: 'SCAN_STAFF_CHANGED',
  stale: 'BADGE_TAGS_CHANGED',
  // The link's holder checks (staff-admin-badges-link.ts); other grants here never use these reasons.
  release: 'BADGE_PASS_NO_HOLDER',
  retention: 'BADGE_HOLDER_MISMATCH',
  // The setup-code write (badge-setup-issue.ts): the person already has a personal PIN.
  proof: 'BADGE_PIN_ALREADY_SET',
} as const;

const staffNotFound = () => new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
const badgeNotFound = () => new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
/** An active badge carries the tags it accepted that are still bound; an ended one carries none. */
async function withTags(ctx: ServiceContext, orgId: string, row: StaffBadgeRow) {
  if (row.endedAt !== null) return badgeDto(row);
  const tags = await badgeTags(ctx.env.DB, orgId, row.mode, row.passId, row.id);
  return { ...badgeDto(row), tags };
}

export const badgeDto = (row: StaffBadgeRow): StaffBadge => ({
  id: row.id,
  staffId: row.staffId,
  passId: row.passId,
  templateName: row.templateName,
  mode: row.mode,
  createdByUserId: row.createdByUserId,
  createdAt: row.createdAt,
  endedAt: row.endedAt,
  endCause: row.endCause,
  factor: row.factor,
});

/**
 * The caller's authority in the named org, then the staff member in it. Authority comes first, so a
 * caller outside the org learns nothing about its staff. Every badge route is session only: a key gets
 * 401 at the route.
 */
export async function authorized(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  capability: 'scanning:read' | 'scanning:manage' | 'org:manage',
): Promise<{ authority: Session; staff: ScanStaffRow }> {
  const authority = await tenantAuthorityOf(ctx, auth, orgId, capability);
  if (authority.kind !== 'session') throw new ForbiddenError();
  const staff = await staffTarget(ctx, orgId, staffId);
  if (!staff) throw staffNotFound();
  return { authority, staff };
}

export function badgeGrant(
  ctx: ServiceContext,
  purpose: string,
  authority: Session,
  staffId: string,
  tables: readonly string[],
  checks: Parameters<typeof grant>[1]['checks'] = [],
): Grant {
  return grant(ctx, {
    purpose,
    principal: tenantPrincipal(authority),
    checks: [...capabilityChecks(authority), ...checks],
    tables: [...tables],
    codes: CHANGED,
    target: staffId,
  });
}

export const actor = (authority: Session) =>
  ({ actorType: 'user', actorId: authority.userId }) as const;

/** A staff member's badges in the caller's mode: active ones, or every one with `includeEnded`. */
export async function listBadges(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  includeEnded: boolean,
): Promise<StaffBadge[]> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'scanning:read');
  const rows = (await listStaffBadges(ctx.env.DB, orgId, staffId, { includeEnded })).filter(
    (r) => r.mode === authority.mode,
  );
  const states = await badgeOnboardingState(
    ctx.env.DB,
    orgId,
    authority.mode,
    rows.map((r) => r.id),
    ctx.clock.now(),
  );
  return Promise.all(
    rows.map(async (r) => {
      const onboarding = states.get(r.id);
      return { ...(await withTags(ctx, orgId, r)), ...(onboarding ? { onboarding } : {}) };
    }),
  );
}

export async function getBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  badgeId: string,
): Promise<StaffBadge> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'scanning:read');
  const row = await findStaffBadge(ctx.env.DB, orgId, badgeId);
  if (!row || row.staffId !== staffId || row.mode !== authority.mode) throw badgeNotFound();
  const onboarding = (
    await badgeOnboardingState(ctx.env.DB, orgId, authority.mode, [badgeId], ctx.clock.now())
  ).get(badgeId);
  return { ...(await withTags(ctx, orgId, row)), ...(onboarding ? { onboarding } : {}) };
}

/** Ends an active link; sign-ins end. Ending only tightens, so scanning:manage and no step-up. */
export async function unlinkBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  badgeId: string,
): Promise<StaffBadge> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'scanning:manage');
  const row = await findStaffBadge(ctx.env.DB, orgId, badgeId);
  if (!row || row.staffId !== staffId || row.mode !== authority.mode || row.endedAt !== null)
    throw badgeNotFound();
  const g = badgeGrant(
    ctx,
    'org_mode.scan.badge.unlink',
    authority,
    staffId,
    ['scan_staff_badges'],
    [
      exactlyOne(
        'scan_staff_badges',
        { id: badgeId, staff_id: staffId, ended_at: null },
        undefined,
        'config',
      ),
    ],
  );
  addStaffBadgeEnd(g, { id: badgeId, cause: 'unlinked', now: ctx.clock.now() });
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_unlink',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId, passId: row.passId, old: 'active', new: 'unlinked' },
    }),
  );
  await g.commit();
  const ended = await findStaffBadge(ctx.env.DB, orgId, badgeId);
  await mailBadgeNotice(ctx, {
    orgId,
    mode: authority.mode,
    kind: 'unlinked',
    staffName: staff.name,
    passIds: [row.passId],
  });
  return badgeDto(ended ?? row);
}

/** Under the org-scoped PIN purpose, so a reset from either mode clears the codes of every mode. */
async function clearSetupCodes(
  ctx: ServiceContext,
  authority: Session,
  staffId: string,
  cleared: number,
) {
  const g = badgeGrant(ctx, 'org.scan.staff.badge_pin', authority, staffId, ['scan_staff_badges']);
  addSetupCodesClear(g, { staffId });
  g.add(
    audited(g, ctx, {
      orgId: authority.orgId,
      ...actor(authority),
      action: 'scan_staff.badge_setup_code',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { old: 'issued', new: 'none', cleared },
    }),
  );
  await g.commit();
}

/**
 * Clears the personal badge PIN (the trigger ends sign-ins) and, by the same trigger, every setup code of the
 * person. With no PIN set, it clears the codes alone; with neither, nothing is written or sent.
 */
export async function resetBadgePin(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
): Promise<z.infer<typeof ResetBadgePinResponseSchema>> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const pin = await getBadgePin(ctx.env.DB, orgId, staffId);
  if (!pin?.hash) {
    const codes = await countSetupCodes(ctx.env.DB, orgId, staffId);
    if (codes > 0) await clearSetupCodes(ctx, authority, staffId, codes);
    return { badgePinSet: false };
  }
  const g = badgeGrant(ctx, 'org.scan.staff.badge_pin', authority, staffId, ['scan_staff']);
  addBadgePinClear(g, { staffId, now: ctx.clock.now() });
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_pin_reset',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { old: 'set', new: 'none' },
    }),
  );
  await g.commit();
  // The PIN is staff-wide: holders of Live links hear of it from either console mode, Test ones never.
  const live = (await listStaffBadges(ctx.env.DB, orgId, staffId)).filter((b) => b.mode === 'live');
  await mailBadgeNotice(ctx, {
    orgId,
    mode: 'live',
    kind: 'pin_reset',
    staffName: staff.name,
    passIds: live.map((b) => b.passId),
    badgeIds: Object.fromEntries(live.map((b) => [b.passId, b.id])),
  });
  return { badgePinSet: false };
}
