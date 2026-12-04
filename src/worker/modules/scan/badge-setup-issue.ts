import type { z } from 'zod';
import type { SetupCodeIssueSchema } from '../../../shared/contracts/scan-badges.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { lt, orNull } from '../../platform/authority-expr.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  formatSetupCode,
  generateSetupCode,
  SETUP_CODE_TTL_MS,
  setupCodeMac,
} from './badge-setup.ts';
import { audited } from './repo-admin-grant.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import {
  addSetupCodeSet,
  getBadgePinChangedAt,
  getBadgeSetup,
  type SetupCodeColumns,
} from './repo-badge-setup.ts';
import { findStaffBadge, type StaffBadgeRow } from './repo-staff-badges.ts';
import { actor, authorized, badgeGrant, type Session } from './staff-admin-badges.ts';

export type SetupIssue = z.infer<typeof SetupCodeIssueSchema>;

/** A code and the columns that store it. `code` is shown once and kept nowhere. */
export interface PreparedSetup {
  code: string;
  columns: SetupCodeColumns;
}

/**
 * A fresh code for one link. It is issued after the person's last PIN change (`badge_pin_changed_at`), or
 * it would never be valid: the later of now and that stamp plus one.
 */
export async function prepareSetup(
  ctx: ServiceContext,
  input: { orgId: string; badgeId: string; staffId: string; issuedByUserId: string | null },
): Promise<PreparedSetup> {
  const { orgId, badgeId, staffId, issuedByUserId } = input;
  const changedAt = await getBadgePinChangedAt(ctx.env.DB, orgId, staffId);
  const issuedAt = Math.max(ctx.clock.now(), (changedAt ?? -1) + 1);
  const code = generateSetupCode();
  const { hash, macVersion } = await setupCodeMac(ctx.env, { orgId, badgeId, issuedAt, code });
  return {
    code,
    columns: {
      hash,
      macVersion,
      issuedAt,
      expiresAt: issuedAt + SETUP_CODE_TTL_MS,
      issuedByUserId,
    },
  };
}

export const shownOnce = (p: PreparedSetup): SetupIssue => ({
  setupCode: formatSetupCode(p.code),
  setupExpiresAt: p.columns.expiresAt,
});

/** The active link of this person in the caller's mode, or a 404 (an ended or foreign one is not found). */
export async function activeBadgeOf(
  ctx: ServiceContext,
  authority: Session,
  staffId: string,
  badgeId: string,
): Promise<StaffBadgeRow> {
  const row = await findStaffBadge(ctx.env.DB, authority.orgId, badgeId);
  if (!row || row.staffId !== staffId || row.mode !== authority.mode || row.endedAt !== null)
    throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  return row;
}

/**
 * Replaces the code on one link. The write checks, in the same batch, that the link is still active and
 * (for a Live link) the person still has no personal PIN. Issuing a code is not an authority change: no epoch moves.
 */
export async function replaceSetupCode(
  ctx: ServiceContext,
  authority: Session,
  staffId: string,
  badgeId: string,
  hadCode: boolean,
): Promise<SetupIssue> {
  const { orgId } = authority;
  const prepared = await prepareSetup(ctx, {
    orgId,
    badgeId,
    staffId,
    issuedByUserId: authority.userId,
  });
  const g = badgeGrant(
    ctx,
    'org_mode.scan.badge.setup_code',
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
      // Live only: a Test code never sets a PIN, so the Live PIN state is not its business.
      ...(authority.mode === 'live'
        ? [
            exactlyOne('scan_staff', { id: staffId, badge_pin_hash: null }, undefined, 'proof'),
            // A PIN change that raced the issue would kill the code at birth: the issue fails and the caller retries.
            exactlyOne(
              'scan_staff',
              { id: staffId, badge_pin_changed_at: orNull(lt(prepared.columns.issuedAt)) },
              undefined,
              'config',
            ),
          ]
        : []),
    ],
  );
  addSetupCodeSet(g, { badgeId, ...prepared.columns });
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_setup_code',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId, old: hadCode ? 'issued' : 'none', new: 'issued' },
    }),
  );
  await g.commit();
  ctx.log.info('scan.badge_setup', { orgId });
  return shownOnce(prepared);
}

/** `POST /scan-staff/{id}/badges/{badgeId}/setup-code`: a new code; the old one is dead. */
export async function newSetupCode(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  badgeId: string,
): Promise<SetupIssue> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const row = await activeBadgeOf(ctx, authority, staffId, badgeId);
  // A Test badge rehearses setup: the person's Live PIN neither blocks it nor shows through it.
  if (authority.mode === 'live' && (await getBadgePin(ctx.env.DB, orgId, staffId))?.hash)
    throw new ConflictError('This person already has a badge PIN.', 'BADGE_PIN_ALREADY_SET');
  const had = Boolean((await getBadgeSetup(ctx.env.DB, orgId, row.id))?.hash);
  return replaceSetupCode(ctx, authority, staffId, row.id, had);
}
