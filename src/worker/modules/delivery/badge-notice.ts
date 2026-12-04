import { z } from 'zod';
import {
  BADGE_NOTICE_KINDS,
  badgeAdminEmail,
  badgeHolderEmail,
} from '../../email/staff-badge.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';
import { captureEmail } from '../sandbox/capture.ts';
import type { OutboxRow } from './repo-outbox-map.ts';
import { finishOutbox } from './repo-outbox-processing.ts';

/**
 * What a staff-badge notice queued for a Test pass carries in its outbox row: names and ids, never a
 * code, PIN or link. The message is rendered when it is captured, so the inbox shows the real mail.
 */
export const BadgeNoticePayloadSchema = z.object({
  kind: z.enum(BADGE_NOTICE_KINDS),
  audience: z.enum(['holder', 'admin']),
  staff: z.string(),
  staffId: z.string().optional(),
  badgeId: z.string().optional(),
  pass: z.string().optional(),
});
export type BadgeNoticePayload = z.infer<typeof BadgeNoticePayloadSchema>;

/**
 * Ends a staff-badge notice row. A Test pass captures it to the Test inbox, never the mailer;
 * the notice of a Live pass is not queued this way, so one found here ends stale.
 */
export async function deliverBadgeNotice(
  ctx: ServiceContext,
  input: {
    row: OutboxRow;
    lease: string;
    pass: Pass;
    to: string;
    notice: BadgeNoticePayload;
    stillCurrent: () => Promise<boolean>;
  },
): Promise<void> {
  const { row, lease, pass, notice: n } = input;
  const org = await getOrg(ctx.env.DB, pass.orgId);
  if (pass.mode !== 'test' || !org) {
    await finishOutbox(ctx.env.DB, row.id, lease, 'cancelled', ctx.clock.now(), 'DELIVERY_STALE');
    return;
  }
  const base = baseUrl(ctx.env);
  const email =
    n.audience === 'holder'
      ? badgeHolderEmail(n.kind, {
          base,
          pass: n.pass ?? 'pass',
          org: org.name,
          staff: n.staff,
          badgeId: n.badgeId,
        })
      : badgeAdminEmail(n.kind, {
          base,
          staff: n.staff,
          org: org.name,
          orgId: pass.orgId,
          staffId: n.staffId,
          pass: n.pass,
        });
  if (!email) {
    await finishOutbox(ctx.env.DB, row.id, lease, 'cancelled', ctx.clock.now(), 'DELIVERY_STALE');
    return;
  }
  if (!(await input.stillCurrent())) return;
  await captureEmail(ctx, {
    row,
    lease,
    orgId: pass.orgId,
    eventPassId: pass.id,
    passId: pass.id,
    to: input.to,
    email,
  });
}
