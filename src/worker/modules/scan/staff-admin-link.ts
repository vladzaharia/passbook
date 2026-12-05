import type { z } from 'zod';
import type { ScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import { normalizeEmail } from '../../../shared/email.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { epochIs, rowIs } from '../../platform/authority-checks.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import {
  activeUserByEmail,
  addStaffLinkSet,
  liveLinkOf,
  orgTakesLinks,
  staffLinkOf,
} from './repo-staff-link.ts';
import { committedStaffOf, type StaffAuthority } from './staff-admin.ts';
import { authorized } from './staff-admin-badges.ts';
import { STAFF_CODES } from './staff-statements.ts';

type StaffDto = z.infer<typeof ScanStaffSchema>;

export const LINK_USER_NOT_FOUND = 'SCAN_STAFF_USER_NOT_FOUND';
export const LINK_USER_TAKEN = 'SCAN_STAFF_USER_LINKED';
export const LINK_STAFF_LINKED = 'SCAN_STAFF_ALREADY_LINKED';
export const LINK_ORG_KIND = 'SCAN_STAFF_LINK_ORG';
export const LINK_STAFF_REVOKED = 'SCAN_STAFF_REVOKED';

/** The committed staff row with the link it now holds. */
async function committed(
  ctx: ServiceContext,
  auth: AuthContext,
  authority: StaffAuthority,
  staffId: string,
): Promise<StaffDto> {
  if (auth.kind !== 'session') throw new ForbiddenError();
  return committedStaffOf(ctx, auth, authority, staffId);
}

/**
 * Links a live staff row to the PassBook user with this email. A session needs `scanning:manage`, as
 * editing staff does. It takes no seat: the row already holds one under `scanning.staff`.
 */
export async function linkStaff(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  rawEmail: string,
): Promise<StaffDto> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'scanning:manage');
  if (staff.disabledAt !== null)
    throw new ConflictError('This staff member is revoked. Enable them first.', LINK_STAFF_REVOKED);
  if (!(await orgTakesLinks(ctx.env.DB, orgId)))
    throw new ConflictError('Staff links are not available in this org.', LINK_ORG_KIND);
  const user = await activeUserByEmail(ctx.env.DB, normalizeEmail(rawEmail));
  if (!user) throw new NotFoundError('No PassBook user has that email.', LINK_USER_NOT_FOUND);
  const current = await staffLinkOf(ctx.env.DB, orgId, staffId);
  if (current?.userId === user.id) return committed(ctx, auth, authority, staffId);
  if (current)
    throw new ConflictError(
      'This staff member is already linked. Unlink first.',
      LINK_STAFF_LINKED,
    );
  if (await liveLinkOf(ctx.env.DB, orgId, user.id))
    throw new ConflictError('That person is already linked to staff here.', LINK_USER_TAKEN);
  const g = adminGrant(
    ctx,
    'org.scan.staff.link',
    authority.userId,
    authority,
    orgId,
    [
      epochIs('scan_staff', staffId, 'auth_epoch', staff.authEpoch),
      rowIs('scan_staff', staffId, { user_id: null }),
    ],
    STAFF_CODES,
    staffId,
  );
  addStaffLinkSet(g, staffId, user.id, ctx.clock.now());
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, authority.userId),
      action: 'scan_staff.link',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { userId: user.id },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    const info = classifyD1Error(error);
    if (info?.kind === 'unique' && /scan_staff_org_user|scan_staff\.user_id/.test(info.detail))
      throw new ConflictError('That person is already linked to staff here.', LINK_USER_TAKEN);
    throw error;
  }
  return committed(ctx, auth, authority, staffId);
}

/** Ends the link of a staff row, revoked or not. A row with no link answers as it is. */
export async function unlinkStaff(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
): Promise<StaffDto> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'scanning:manage');
  const current = await staffLinkOf(ctx.env.DB, orgId, staffId);
  if (!current) return committed(ctx, auth, authority, staffId);
  const g = adminGrant(
    ctx,
    'org.scan.staff.unlink',
    authority.userId,
    authority,
    orgId,
    [
      epochIs('scan_staff', staffId, 'auth_epoch', staff.authEpoch),
      rowIs('scan_staff', staffId, { user_id: current.userId }),
    ],
    STAFF_CODES,
    staffId,
  );
  addStaffLinkSet(g, staffId, null, ctx.clock.now());
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, authority.userId),
      action: 'scan_staff.unlink',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { userId: current.userId },
    }),
  );
  await g.commit();
  return committed(ctx, auth, authority, staffId);
}
