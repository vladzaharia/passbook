import type { z } from 'zod';
import type {
  CreateStaffBadgeSchema,
  ResetBadgePinResponseSchema,
  StaffBadgePreviewQuerySchema,
  StaffBadgePreviewSchema,
  StaffBadgeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { lookupHashOf } from '../passes/scan-code.ts';
import { audited } from './repo-admin-grant.ts';
import { addBadgePinClear, getBadgePin } from './repo-badge-pin.ts';
import type { ScanStaffRow } from './repo-staff.ts';
import {
  badgePassNotice,
  badgeTags,
  badgeTagsAre,
  passesByMember,
} from './repo-staff-badge-admin.ts';
import {
  addStaffBadgeEnd,
  addStaffBadgeLink,
  classifyBadgeLinkError,
  findStaffBadge,
  listStaffBadges,
  type StaffBadgeRow,
} from './repo-staff-badges.ts';
import { staffTarget } from './staff-admin.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';

type StaffBadge = z.infer<typeof StaffBadgeSchema>;
type CreateStaffBadge = z.infer<typeof CreateStaffBadgeSchema>;
type Session = Extract<TenantPassWrite, { kind: 'session' }>;

const BADGE_TABLES = ['scan_staff_badges'] as const;
const CHANGED = {
  config: 'SCAN_STAFF_CHANGED',
  lineage: 'SCAN_STAFF_CHANGED',
  stale: 'BADGE_TAGS_CHANGED',
} as const;

const staffNotFound = () => new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
const badgeNotFound = () => new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
const passNotFound = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
const tagsChanged = () =>
  new ConflictError(
    'The tags on this pass changed. Review them and link again.',
    'BADGE_TAGS_CHANGED',
  );
const sameIds = (a: readonly string[], b: readonly string[]) => {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((id) => set.has(id));
};
/** An active badge carries the tags bound on its pass and owner; an ended one carries none. */
async function withTags(ctx: ServiceContext, orgId: string, row: StaffBadgeRow) {
  if (row.endedAt !== null) return badgeDto(row);
  return { ...badgeDto(row), tags: await badgeTags(ctx.env.DB, orgId, row.mode, row.passId) };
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
});

/**
 * The caller's authority in the named org, then the staff member in it. Authority comes first, so a
 * caller outside the org learns nothing about its staff. A key never links, unlinks or resets: those
 * need a person who just signed in again with Polaris ID.
 */
async function authorized(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  capability: 'scanning:read' | 'scanning:manage' | 'org:manage',
): Promise<{ authority: Session; staff: ScanStaffRow }> {
  if (auth.kind !== 'session')
    throw new ForbiddenError(
      'Staff badges change only in the console, after signing in again.',
      'STEP_UP_REQUIRED',
    );
  const authority = await tenantAuthorityOf(ctx, auth, orgId, capability);
  if (authority.kind !== 'session') throw new ForbiddenError();
  const staff = await staffTarget(ctx, orgId, staffId);
  if (!staff) throw staffNotFound();
  return { authority, staff };
}

function badgeGrant(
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

const actor = (authority: Session) => ({ actorType: 'user', actorId: authority.userId }) as const;

/** A staff member's badges in the caller's mode: active ones, or every one with `includeEnded`. */
export async function listBadges(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  includeEnded: boolean,
): Promise<StaffBadge[]> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'scanning:read');
  const rows = await listStaffBadges(ctx.env.DB, orgId, staffId, { includeEnded });
  return Promise.all(
    rows.filter((r) => r.mode === authority.mode).map((r) => withTags(ctx, orgId, r)),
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
  return withTags(ctx, orgId, row);
}

/** What a link would take in: the pass and the tags bound on it and its owner. No write. */
export async function previewBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  query: z.infer<typeof StaffBadgePreviewQuerySchema>,
): Promise<z.infer<typeof StaffBadgePreviewSchema>> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const { passId, templateId, memberId } = query;
  const input = passId ? { passId } : templateId && memberId ? { templateId, memberId } : null;
  if (!input) throw new ValidationError('Name a pass, or a template and a member number.');
  const id = await passOf(ctx, authority, input);
  return { passId: id, tags: await badgeTags(ctx.env.DB, orgId, authority.mode, id) };
}

/** The one active pass a body names: by id, or by template and member number (two or more is ambiguous). */
async function passOf(
  ctx: ServiceContext,
  authority: Session,
  input: { passId: string } | { templateId: string; memberId: string },
): Promise<string> {
  if ('passId' in input) {
    if (!(await badgePassNotice(ctx.env.DB, authority.orgId, input.passId))) throw passNotFound();
    return input.passId;
  }
  const ids = await passesByMember(
    ctx.env.DB,
    authority.orgId,
    authority.mode,
    input.templateId,
    await lookupHashOf(input.memberId),
  );
  if (ids.length > 1)
    throw new ConflictError(
      'More than one pass has that member number. Link by pass.',
      'BADGE_PASS_AMBIGUOUS',
    );
  const [id] = ids;
  if (!id) throw passNotFound();
  return id;
}

function linkRefused(error: unknown): never {
  const refusal = classifyBadgeLinkError(error);
  if (refusal === 'pass_linked')
    throw new ConflictError('That pass is already a staff badge.', 'BADGE_PASS_LINKED');
  if (refusal === 'staff_limit')
    throw new ConflictError('This person has 3 badges. Unlink one first.', 'BADGE_LIMIT');
  if (refusal === 'not_in_org') throw passNotFound();
  throw error;
}

/** Links a pass as a badge, with exactly the bound tags the admin was shown; sign-ins end. */
export async function linkBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  input: CreateStaffBadge,
): Promise<StaffBadge> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const passId = await passOf(ctx, authority, input);
  const tags = await badgeTags(ctx.env.DB, orgId, authority.mode, passId);
  const tagIds = tags.map((t) => t.id);
  const accepted = input.acceptedTags;
  if ((accepted === undefined && tags.length > 0) || !sameIds(accepted ?? [], tagIds))
    throw tagsChanged();
  const id = ctx.ids.id();
  const g = badgeGrant(ctx, 'org_mode.scan.badge.link', authority, staffId, BADGE_TABLES, [
    badgeTagsAre(passId, accepted ?? []),
  ]);
  addStaffBadgeLink(g, {
    id,
    staffId,
    passId,
    createdByUserId: authority.userId,
    now: ctx.clock.now(),
  });
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_link',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId: id, passId, tagIds, old: null, new: 'active' },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    linkRefused(error);
  }
  const row = await findStaffBadge(ctx.env.DB, orgId, id);
  if (!row) throw new AppError('BADGE_LINK_LOST', 500, 'The badge was not saved. Try again.');
  await mailBadgeNotice(ctx, { orgId, kind: 'linked', staffName: staff.name, passIds: [passId] });
  return { ...badgeDto(row), tags };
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
  const g = badgeGrant(ctx, 'org_mode.scan.badge.unlink', authority, staffId, BADGE_TABLES, [
    exactlyOne(
      'scan_staff_badges',
      { id: badgeId, staff_id: staffId, ended_at: null },
      undefined,
      'config',
    ),
  ]);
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
    kind: 'unlinked',
    staffName: staff.name,
    passIds: [row.passId],
  });
  return badgeDto(ended ?? row);
}

/** Clears the personal badge PIN (the trigger ends sign-ins). With none set, nothing is written or sent. */
export async function resetBadgePin(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
): Promise<z.infer<typeof ResetBadgePinResponseSchema>> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const pin = await getBadgePin(ctx.env.DB, orgId, staffId);
  if (!pin?.hash) return { badgePinSet: false };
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
  const badges = await listStaffBadges(ctx.env.DB, orgId, staffId);
  await mailBadgeNotice(ctx, {
    orgId,
    kind: 'pin_reset',
    staffName: staff.name,
    passIds: badges.map((b) => b.passId),
  });
  return { badgePinSet: false };
}
