import {
  type BadgeNoticeKind,
  badgeAdminEmail,
  badgeHolderEmail,
} from '../../email/staff-badge.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { orgNameOf } from './repo-pin-only.ts';
import { badgePassNotice } from './repo-staff-badge-admin.ts';

type NoticeInput = {
  orgId: string;
  mode: 'live' | 'test';
  kind: BadgeNoticeKind;
  staffName: string;
  passIds: readonly string[];
  /** False sends the holders only. Default: org admins too. */
  admins?: boolean;
};

/**
 * Tells the holders of the passes and every org admin that a staff badge changed. Runs after the commit,
 * so nothing here fails or hides the change: every error is logged with a code, never raised, and no
 * address or content is logged. In test mode holders get nothing, like other sandbox pass mail.
 */
export async function mailBadgeNotice(ctx: ServiceContext, input: NoticeInput): Promise<void> {
  try {
    await sendBadgeNotice(ctx, input);
  } catch {
    // Setup errors (org, admins, mailer) can carry addresses, so none is logged.
    ctx.log.error('scan.badge_notice', {
      orgId: input.orgId,
      code: 'BADGE_NOTICE_FAILED',
      kind: input.kind,
    });
  }
}

async function sendBadgeNotice(ctx: ServiceContext, input: NoticeInput): Promise<void> {
  const db = ctx.env.DB;
  const org = await orgNameOf(db, input.orgId);
  if (!org) return;
  // A developer org sends no real mail (PX7); the change itself stands.
  if (await isPreviewOnlyOrg(db, input.orgId)) {
    ctx.log.info('scan.badge_notice', {
      orgId: input.orgId,
      code: 'BADGE_NOTICE_PREVIEW_ONLY',
      kind: input.kind,
    });
    return;
  }
  const base = baseUrl(ctx.env);
  const messages: { to: string; subject: string; text: string; html: string }[] = [];
  const holders = new Set<string>();
  for (const passId of input.mode === 'live' ? input.passIds : []) {
    const pass = await badgePassNotice(db, input.orgId, passId);
    if (!pass?.holderEmail || holders.has(pass.holderEmail)) continue;
    holders.add(pass.holderEmail);
    const mail = badgeHolderEmail(base, input.kind, pass.templateName ?? 'pass', org.name);
    messages.push({ to: pass.holderEmail, ...mail });
  }
  if (input.admins !== false) {
    const admin = badgeAdminEmail(base, input.kind, input.staffName, org.name);
    for (const to of await readOrgAdminEmails(db, input.orgId)) messages.push({ to, ...admin });
  }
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
