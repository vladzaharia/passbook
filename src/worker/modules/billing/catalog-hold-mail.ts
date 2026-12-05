import { catalogHoldEmail, catalogHoldGrewEmail } from '../../email/catalog-hold.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { platformAdminEmails } from '../identities/repo-provision.ts';

/** Mails every platform admin; best effort, the audit row and the log carry the hold. A failure, recipient lookup included, logs a code, never an address. */
async function sendAll(
  ctx: ServiceContext,
  mail: ReturnType<typeof catalogHoldEmail>,
): Promise<void> {
  let failed = 0;
  try {
    const mailer = createEmailBindingMailer(ctx.env);
    for (const to of await platformAdminEmails(ctx.env.DB)) {
      try {
        await mailer.send({ to, ...mail });
      } catch {
        failed++;
      }
    }
  } catch {
    failed++;
  }
  if (failed)
    ctx.log.error('catalog.hold_mail_failed', { code: 'CATALOG_HOLD_MAIL_FAILED', failed });
}

export const sendHoldMail = (
  ctx: ServiceContext,
  v: { version: number; keys: string[]; orgs: number; at: number },
) => {
  const base = baseUrl(ctx.env);
  return sendAll(ctx, catalogHoldEmail(base, v, `${base}/admin/platform/catalog/${v.version}`));
};

export const sendGrewMail = (ctx: ServiceContext, v: { version: number; keys: string[] }) => {
  const base = baseUrl(ctx.env);
  return sendAll(ctx, catalogHoldGrewEmail(base, v, `${base}/admin/platform/catalog/${v.version}`));
};
