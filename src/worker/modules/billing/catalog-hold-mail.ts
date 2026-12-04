import { catalogHoldEmail } from '../../email/catalog-hold.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { platformAdminEmails } from '../identities/repo-provision.ts';

/** Mails every platform admin; best effort, the audit row and the log carry the hold. A failure logs a code, never an address. */
export async function sendHoldMail(
  ctx: ServiceContext,
  v: { version: number; keys: string[]; orgs: number; at: number },
): Promise<void> {
  const base = baseUrl(ctx.env);
  const mail = catalogHoldEmail(base, v, `${base}/admin/platform/catalog/${v.version}`);
  const mailer = createEmailBindingMailer(ctx.env);
  let failed = 0;
  for (const to of await platformAdminEmails(ctx.env.DB)) {
    try {
      await mailer.send({ to, ...mail });
    } catch {
      failed++;
    }
  }
  if (failed)
    ctx.log.error('catalog.hold_mail_failed', { code: 'CATALOG_HOLD_MAIL_FAILED', failed });
}
