import {
  type BadgeNoticeKind,
  badgeAdminEmail,
  badgeHolderEmail,
} from '../../email/staff-badge.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { BadgeNoticePayload } from '../delivery/badge-notice-payload.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { orgNameOf } from './repo-pin-only.ts';
import { badgePassNotice } from './repo-staff-badge-admin.ts';

type NoticeInput = {
  orgId: string;
  mode: 'live' | 'test';
  kind: BadgeNoticeKind;
  staffName: string;
  staffId?: string;
  /** The passes whose holders are told. */
  passIds: readonly string[];
  /** The badge each holder's Set up button opens, by pass id. */
  badgeIds?: Readonly<Record<string, string>>;
  /** The pass an admin-only notice is about: named in the mail and the pass a Test copy is filed under. */
  aboutPassId?: string;
  /** False sends the holders only. Default: org admins too. */
  admins?: boolean;
  /** A first PIN set: the admins read "Badge ready" instead of the kind's own copy. */
  ready?: boolean;
};

type Message = {
  to: string;
  audience: 'holder' | 'admin';
  passId: string | null;
  notice: BadgeNoticePayload;
};

/**
 * Tells the holders of the passes and every org admin that a staff badge changed. Runs after the commit,
 * so nothing here fails or hides the change: every error is logged with a code, never raised, and no
 * address or content is logged. A Live badge's mail goes through the mailer. A Test badge's goes to
 * nobody real: each message is queued as a Test-inbox capture of its pass.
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

async function messagesOf(ctx: ServiceContext, input: NoticeInput): Promise<Message[]> {
  const db = ctx.env.DB;
  const messages: Message[] = [];
  const holders = new Set<string>();
  for (const passId of input.passIds) {
    const pass = await badgePassNotice(db, input.orgId, passId, input.mode);
    if (!pass?.holderEmail || holders.has(pass.holderEmail)) continue;
    holders.add(pass.holderEmail);
    messages.push({
      to: pass.holderEmail,
      audience: 'holder',
      passId,
      notice: {
        kind: input.kind,
        audience: 'holder',
        staff: input.staffName,
        pass: pass.templateName ?? 'pass',
        ...(input.badgeIds?.[passId] ? { badgeId: input.badgeIds[passId] } : {}),
      },
    });
  }
  // A Test change never reaches the admins: real addresses stay out of the Test inbox.
  if (input.admins === false || input.mode === 'test') return messages;
  const about = input.aboutPassId
    ? ((await badgePassNotice(db, input.orgId, input.aboutPassId, input.mode))?.templateName ??
      undefined)
    : undefined;
  const notice: BadgeNoticePayload = {
    kind: input.ready ? 'ready' : input.kind,
    audience: 'admin',
    staff: input.staffName,
    ...(input.staffId ? { staffId: input.staffId } : {}),
    ...(about ? { pass: about } : {}),
  };
  const filed = input.passIds[0] ?? input.aboutPassId ?? null;
  for (const to of await readOrgAdminEmails(db, input.orgId))
    messages.push({ to, audience: 'admin', passId: filed, notice });
  return messages;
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
  const messages = await messagesOf(ctx, input);
  const mailer = input.mode === 'live' ? createEmailBindingMailer(ctx.env) : null;
  let sent = 0;
  let failed = 0;
  for (const message of messages) {
    try {
      if (mailer) {
        const n = message.notice;
        const mail =
          message.audience === 'holder'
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
                orgId: input.orgId,
                staffId: n.staffId,
                pass: n.pass,
              });
        if (!mail) continue;
        await mailer.send({ to: message.to, ...mail });
      } else if (!(await captureForTestInbox(ctx, message))) continue;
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
    mode: input.mode,
    sent,
    failed,
  });
}

/** Sends the message to the queue to be filed as a capture of its Test pass; false when there is no Test pass to file it under. */
async function captureForTestInbox(ctx: ServiceContext, message: Message): Promise<boolean> {
  const pass = message.passId ? await getPass(ctx.env.DB, message.passId) : null;
  if (pass?.mode !== 'test') return false;
  await ctx.env.JOBS.send({
    kind: 'badge.notice_test',
    orgId: pass.orgId,
    passId: pass.id,
    notice: { ...message.notice, messageId: ctx.ids.id() },
  });
  return true;
}
