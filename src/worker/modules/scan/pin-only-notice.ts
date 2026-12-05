import { approverCapEmail } from '../../email/approver-cap.ts';
import { pinOrgCapEmail } from '../../email/pin-digest.ts';
import { pinOnlyOffEmail } from '../../email/pin-only-off.ts';
import { claim } from '../../platform/counters.ts';
import { first } from '../../platform/db.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { notPreviewOnlySql } from '../developer/repo-fence.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';

const DAY = 24 * 3_600_000;

/** The org's name, for a mail: none for a developer org. */
const mailableOrgName = (db: D1Database, orgId: string) =>
  first<{ name: string }>(
    db,
    `SELECT name FROM orgs WHERE id = ? AND ${notPreviewOnlySql('orgs.id')}`,
    [orgId],
  );

/**
 * Tell every org admin that wrong PINs switched PIN-only off. At most one mail an org a day, so a
 * paired device cannot use it to flood admin inboxes. A failed send is logged, never raised.
 */
export async function mailPinOnlyOff(ctx: ServiceContext, orgId: string): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  if (!(await claim(db, `scan:pinonly-mail:${orgId}`, now - (now % DAY)))) return;
  const org = await mailableOrgName(db, orgId);
  if (!org) return;
  const mail = pinOnlyOffEmail(baseUrl(ctx.env), org.name);
  const mailer = createEmailBindingMailer(ctx.env);
  let sent = 0;
  let failed = 0;
  for (const to of await readOrgAdminEmails(db, orgId)) {
    try {
      await mailer.send({ to, ...mail });
      sent++;
    } catch {
      // Provider errors can carry message content, so none is logged.
      failed++;
    }
  }
  // The day is claimed before the send, so a failed send is not retried today: the log says so.
  ctx.log[failed ? 'error' : 'info']('scan.pin_only_mail', {
    orgId,
    code: failed ? 'PIN_ONLY_MAIL_FAILED' : 'PIN_ONLY_MAIL',
    claimed: true,
    sent,
    failed,
  });
}

/** Tell every org admin the org's wrong named PINs reached the day's alert level; once an org a day, at once. */
export async function mailPinOrgCap(ctx: ServiceContext, orgId: string): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  if (!(await claim(db, `scan:pincap-mail:${orgId}`, now - (now % DAY)))) return;
  const org = await mailableOrgName(db, orgId);
  if (!org) return;
  const mail = pinOrgCapEmail(baseUrl(ctx.env), org.name);
  const mailer = createEmailBindingMailer(ctx.env);
  let sent = 0;
  let failed = 0;
  for (const to of await readOrgAdminEmails(db, orgId)) {
    try {
      await mailer.send({ to, ...mail });
      sent++;
    } catch {
      failed++;
    }
  }
  ctx.log[failed ? 'error' : 'info']('scan.pin_org_cap_mail', {
    orgId,
    code: failed ? 'PIN_ORG_CAP_MAIL_FAILED' : 'PIN_ORG_CAP_MAIL',
    claimed: true,
    sent,
    failed,
  });
}

/** Tell every org admin an approver hit the hourly cap; once an org a day. */
export async function mailApproverCap(ctx: ServiceContext, orgId: string): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  if (!(await claim(db, `scan:approvercap-mail:${orgId}`, now - (now % DAY)))) return;
  const org = await mailableOrgName(db, orgId);
  if (!org) return;
  const mail = approverCapEmail(baseUrl(ctx.env), org.name);
  const mailer = createEmailBindingMailer(ctx.env);
  let sent = 0;
  let failed = 0;
  for (const to of await readOrgAdminEmails(db, orgId)) {
    try {
      await mailer.send({ to, ...mail });
      sent++;
    } catch {
      failed++;
    }
  }
  ctx.log[failed ? 'error' : 'info']('scan.approver_cap_mail', {
    orgId,
    code: failed ? 'APPROVER_CAP_MAIL_FAILED' : 'APPROVER_CAP_MAIL',
    claimed: true,
    sent,
    failed,
  });
}
