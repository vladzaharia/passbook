import {
  type BadgeNoticeKind,
  badgeAdminEmail,
  badgeHolderEmail,
} from '../../email/staff-badge.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { orgNameOf } from './repo-pin-only.ts';
import { badgePassNotice } from './repo-staff-badge-admin.ts';

/**
 * Tells the holders of the passes and every org admin that a staff badge changed. Runs after the commit:
 * a failed send is counted and logged with a code, never raised, and no address or content is logged.
 */
export async function mailBadgeNotice(
  ctx: ServiceContext,
  input: { orgId: string; kind: BadgeNoticeKind; staffName: string; passIds: readonly string[] },
): Promise<void> {
  const db = ctx.env.DB;
  const org = await orgNameOf(db, input.orgId);
  if (!org) return;
  const base = baseUrl(ctx.env);
  const messages: { to: string; subject: string; text: string; html: string }[] = [];
  const holders = new Set<string>();
  for (const passId of input.passIds) {
    const pass = await badgePassNotice(db, input.orgId, passId);
    if (!pass?.holderEmail || holders.has(pass.holderEmail)) continue;
    holders.add(pass.holderEmail);
    const mail = badgeHolderEmail(base, input.kind, pass.templateName ?? 'pass', org.name);
    messages.push({ to: pass.holderEmail, ...mail });
  }
  const admin = badgeAdminEmail(base, input.kind, input.staffName, org.name);
  for (const to of await readOrgAdminEmails(db, input.orgId)) messages.push({ to, ...admin });
  const mailer = createEmailBindingMailer(ctx.env);
  let sent = 0;
  let failed = 0;
  for (const message of messages) {
    try {
      await mailer.send(message);
      sent++;
    } catch {
      // Provider errors can carry message content, so none is logged.
      failed++;
    }
  }
  ctx.log[failed ? 'error' : 'info']('scan.badge_notice', {
    orgId: input.orgId,
    code: failed ? 'BADGE_NOTICE_FAILED' : 'BADGE_NOTICE',
    kind: input.kind,
    sent,
    failed,
  });
}
