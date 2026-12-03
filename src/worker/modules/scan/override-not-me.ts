import type { z } from 'zod';
import type { ApprovalNotMeSchema } from '../../../shared/contracts/scan-badges.ts';
import { grant } from '../../platform/authority.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { audited } from './repo-admin-grant.ts';
import { addBadgeDisowned } from './repo-approvals.ts';
import { receiptOf } from './repo-override.ts';
import { getStaff } from './repo-staff.ts';
import { addStaffBadgeEnd } from './repo-staff-badges.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';

const notFound = () => new NotFoundError('Approval not found.', 'APPROVAL_NOT_FOUND');

/**
 * `POST /me/approvals/{id}/not-me`: the Manager whose badge approved an override says it was not them. The
 * badge link ends (the epoch trigger voids every grant and sign-in it backs), the person's badge PIN is cleared
 * (trigger) and the link is marked disowned, so the same pass cannot be linked again until its code is rotated and the org's admins are told.
 * Only the signed-in owner of the badge's pass can say it; anyone else gets not found. A repeat is a no-op.
 */
export async function disownOverride(
  ctx: ServiceContext,
  who: { userId: string; sessionIdHash: string },
  overrideId: string,
  body: z.infer<typeof ApprovalNotMeSchema>,
): Promise<{ ok: true }> {
  const r = await receiptOf(ctx.env.DB, overrideId);
  if (!r || r.ownerUserId !== who.userId) throw notFound();
  if (r.badgeEndedAt !== null) return { ok: true };
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.pass.holder_remove',
    principal: {
      kind: 'holder',
      passId: r.passId,
      proof: { via: 'session', userId: who.userId, sessionIdHash: who.sessionIdHash },
    },
    checks: [],
    target: r.passId,
    tables: ['scan_staff_badges'],
  });
  addStaffBadgeEnd(g, { id: r.badgeId, cause: 'unlinked', now });
  addBadgeDisowned(g, {
    id: r.badgeId,
    now,
    codeHash: r.scanCode ? await sha256Hex(r.scanCode) : null,
  });
  g.add(
    audited(g, ctx, {
      orgId: r.orgId,
      actorType: 'user',
      actorId: who.userId,
      action: 'scan.approval.disowned',
      targetType: 'scan_staff',
      targetId: r.staffId,
      detail: { overrideId, badgeId: r.badgeId, noted: Boolean(body.note) },
    }),
  );
  await g.commit();
  const staff = await getStaff(ctx.env.DB, r.orgId, r.staffId);
  await mailBadgeNotice(ctx, {
    orgId: r.orgId,
    mode: r.mode,
    kind: 'override_not_me',
    staffName: staff?.name ?? 'A manager',
    passIds: [r.passId],
  });
  return { ok: true };
}
