import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanStaffSchema, UpdateScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { bump } from '../../platform/counters.ts';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgIsActive } from '../orgs/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { pageStaffBadgeStates, staffBadgeStates } from './badge-onboarding.ts';
import { HOUR_MS } from './override-caps.ts';
import { practiceGate, practiceTestOnly } from './practice-staff.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { approverGrantCountsSince } from './repo-override.ts';
import { pinOnlyOff } from './repo-pin-only.ts';
import { isPracticeStaff } from './repo-practice-sam.ts';
import { ownPracticeStaffId, practiceOwnerOf } from './repo-practice-staff.ts';
import { getStaffAdmin, type ScanStaffRow, staffSlot } from './repo-staff.ts';
import { getStaffBase } from './repo-staff-base.ts';
import { staffLinkOf, staffLinks } from './repo-staff-link.ts';
import {
  decodeStaffCursor,
  encodeStaffCursor,
  STAFF_PAGE_LIMIT,
  STAFF_PAGE_MAX,
  type StaffPage,
} from './repo-staff-page.ts';
import { newCapture } from './setup-capture.ts';
import { staffViews } from './staff-admin-views.ts';
import { commitPinReset, commitStaffUpdate } from './staff-admin-writes.ts';
import {
  type CreateStaff,
  planStaff,
  STAFF_CODES,
  staffMutationError,
  staffStatements,
} from './staff-statements.ts';

/** One minute window per user: 60 writes or 240 reads. */
export async function staffRateLimit(ctx: ServiceContext, userId: string, write: boolean) {
  const now = ctx.clock.now();
  const window = now - (now % 60_000);
  const key = `scan:staff-admin:${write ? 'write' : 'read'}:${userId}`;
  if ((await bump(ctx.env.DB, key, window)) > (write ? 60 : 240))
    throw new RateLimitedError(Math.ceil((window + 60_000 - now) / 1000));
}

/** The staff row in the named organization, before any tenant authority exists for it. */
export async function staffTarget(
  ctx: ServiceContext,
  orgId: string,
  id: string,
  practiceOwner?: string,
) {
  const staff = await getStaffAdmin(ctx.env.DB, orgId, id);
  // Practice rows are not Console accounts: no PIN reset, role edit or badge/account link reaches them,
  // except the learner's own through the practice routes.
  if (staff && (await isPracticeStaff(ctx.env.DB, orgId, id))) {
    const owner = practiceOwner ? await practiceOwnerOf(ctx.env.DB, orgId, id) : null;
    return owner && owner.created_by === practiceOwner ? staff : null;
  }
  return staff;
}

type UpdateStaff = z.infer<typeof UpdateScanStaffSchema>;
type StaffDto = z.infer<typeof ScanStaffSchema>;
export type StaffAuthority = Extract<TenantPassWrite, { kind: 'session' }>;

function assertAuthority(
  authority: StaffAuthority,
  session: SessionAuth,
  orgId: string,
  mode: Mode,
  capability: 'scanning:read' | 'scanning:manage',
): void {
  if (
    authority.kind !== 'session' ||
    session.kind !== 'session' ||
    authority.orgId !== orgId ||
    authority.mode !== mode ||
    authority.capability !== capability ||
    session.userId !== authority.userId ||
    session.sessionId !== authority.sessionId ||
    session.mode !== authority.mode ||
    session.amr !== authority.amr ||
    session.roles.length !== authority.sessionRoles.length ||
    session.roles.some((role, index) => role !== authority.sessionRoles[index])
  )
    throw new ForbiddenError();
}

async function _assertOrg(ctx: ServiceContext, orgId: string): Promise<void> {
  if (!(await orgIsActive(ctx.env.DB, orgId)))
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
}

/**
 * The committed account, with its activity when that can be read. A mutation has already
 * committed, so a missing keyset or an unreadable activity never fails it: the plain account
 * answers, with no activity.
 */
async function committedStaff(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  id: string,
): Promise<StaffDto> {
  return {
    ...(await committedAccount(ctx, session, authority, id)),
    link: await staffLinkOf(ctx.env.DB, authority.orgId, id),
  };
}

async function committedAccount(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  id: string,
): Promise<StaffDto> {
  try {
    const result = await staffViews(ctx, session, authority, { staffId: id, limit: 1 }, () =>
      overridesThisHour(ctx, authority.orgId),
    );
    const [staff] = result.items;
    if (staff)
      return {
        ...staff,
        ...(await practiceFlag(ctx, authority, id)),
        overridesThisHour: result.beside?.get(id) ?? 0,
      };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.warn('scan.staff_activity_unavailable', { orgId: authority.orgId, code: error.code });
  }
  const base = await getStaffBase(ctx.env.DB, authority.orgId, id);
  if (!base) throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  return { ...base, pinLockedToday: false, locked: false, today: 0, lastScan: null };
}

/** The marks of the learner's own practice row: the flag, when it was made and by whom. */
const practiceFields = (own: { created_at: number; created_by: string }) => ({
  practice: true as const,
  createdAt: own.created_at,
  createdBy: own.created_by,
});

/** `practice: true` on the learner's own practice row, read only for the caller's own account. */
async function practiceFlag(ctx: ServiceContext, authority: StaffAuthority, id: string) {
  if (authority.mode !== 'test') return {};
  const own = await ownPracticeStaffId(ctx.env.DB, authority.orgId, authority.userId);
  return own?.id === id ? practiceFields(own) : {};
}

/** Overrides each manager granted in the last hour, the window the hourly budget counts. */
const overridesThisHour = (ctx: ServiceContext, orgId: string) =>
  approverGrantCountsSince(ctx.env.DB, orgId, ctx.clock.now() - HOUR_MS);

/** The committed account after a mutation, for the console. */
export const committedStaffOf = (
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  id: string,
) => committedStaff(ctx, session, authority, id);

/** Accounts and PINs are org-wide; the activity and lock status are for the console mode. */
export async function listStaff(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  orgId: string,
  mode: Mode,
  query: {
    q?: string | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  } = {},
) {
  assertAuthority(authority, session, orgId, mode, 'scanning:read');
  const page: StaffPage = {
    q: query.q?.trim() || undefined,
    limit: Math.min(query.limit ?? STAFF_PAGE_LIMIT, STAFF_PAGE_MAX),
    cursor: decodeStaffCursor(query.cursor),
  };
  // Read before the roster: the roster read is pinned to be followed by only a few statements.
  const off = await pinOnlyOff(ctx.env.DB, orgId);
  // Badge states ride the zones' trip: nothing is added after the roster.
  const result = await staffViews(ctx, session, authority, page, async () => {
    const [states, overrides, links] = await Promise.all([
      pageStaffBadgeStates(ctx.env.DB, orgId, mode, page, ctx.clock.now()),
      overridesThisHour(ctx, orgId),
      staffLinks(ctx.env.DB, orgId, page),
    ]);
    return { states, overrides, links };
  });
  // `hasMore` and `nextCursor` are present only when there is more.
  const own =
    mode === 'test' ? await ownPracticeStaffId(ctx.env.DB, orgId, authority.userId) : null;
  const last = result.items.at(-1);
  const { states, overrides, links } = result.beside ?? {};
  return result.authorized
    ? {
        items: result.items.map((i) => ({
          ...i,
          ...(own?.id === i.id ? practiceFields(own) : {}),
          badgeState: states?.get(i.id) ?? 'none',
          link: links?.get(i.id) ?? null,
          overridesThisHour: overrides?.get(i.id) ?? 0,
        })),
        ...(off ? { pinOnlyOff: true } : {}),
        ...(result.hasMore && last ? { hasMore: true, nextCursor: encodeStaffCursor(last) } : {}),
      }
    : { items: [] };
}

/** One person, as the list shows them: the same snapshot, activity and badge state. */
export async function getStaffMember(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<StaffDto> {
  assertAuthority(authority, session, orgId, mode, 'scanning:read');
  const result = await staffViews(ctx, session, authority, { staffId: id, limit: 1 }, async () => {
    const [states, overrides, link] = await Promise.all([
      staffBadgeStates(ctx.env.DB, orgId, mode, [id], ctx.clock.now()),
      overridesThisHour(ctx, orgId),
      staffLinkOf(ctx.env.DB, orgId, id),
    ]);
    return { states, overrides, link };
  });
  const [staff] = result.authorized ? result.items : [];
  if (!staff || !result.beside)
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const { states, overrides, link } = result.beside;
  return {
    ...staff,
    ...(await practiceFlag(ctx, authority, id)),
    badgeState: states.get(id) ?? 'none',
    link,
    overridesThisHour: overrides.get(id) ?? 0,
  };
}

export async function createStaff(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  mode: Mode,
  input: CreateStaff,
) {
  assertAuthority(authority, session, input.orgId, mode, 'scanning:manage');
  if (input.practice && mode !== 'test') throw practiceTestOnly();
  const capture = newCapture({ userId: authority.userId, authority, orgId: input.orgId, mode });
  const plan = await planStaff(ctx, input);
  const g = adminGrant(
    ctx,
    'org.scan.staff.create',
    authority.userId,
    authority,
    input.orgId,
    input.practice ? [] : [staffSlot()],
    STAFF_CODES,
    plan.id,
  );
  const { id, pin } = staffStatements(g, ctx, plan, capture);
  try {
    await g.commit();
  } catch (error) {
    staffMutationError(error);
  }
  return { staff: await committedStaff(ctx, session, authority, id), pin };
}

export async function updateStaff(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  observed: ScanStaffRow,
  mode: Mode,
  input: UpdateStaff,
) {
  assertAuthority(authority, session, observed.orgId, mode, 'scanning:manage');
  const practice = await practiceGate(ctx, authority, observed.orgId, observed.id);
  await commitStaffUpdate(ctx, authority.userId, authority, observed, input, null, practice);
  return committedStaff(ctx, session, authority, observed.id);
}

/** The new PIN is returned only here; see `commitPinReset`. */
export async function resetStaffPin(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: StaffAuthority,
  staff: ScanStaffRow,
  holdsOrgManage = false,
) {
  assertAuthority(authority, session, staff.orgId, authority.mode, 'scanning:manage');
  const practice = await practiceGate(ctx, authority, staff.orgId, staff.id);
  return {
    pin: await commitPinReset(
      ctx,
      authority.userId,
      authority,
      staff,
      holdsOrgManage,
      null,
      undefined,
      practice,
    ),
  };
}
