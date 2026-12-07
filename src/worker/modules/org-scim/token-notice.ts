import { orgScimTokenEmail } from '../../email/org-scim-token.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { orgName } from './repo.ts';

/** Tell every org admin the team sync token was made or revoked. Run it after the change commits and off the request path: a failure is logged, never raised. */
export async function mailScimTokenChange(
  ctx: ServiceContext,
  orgId: string,
  change: 'made' | 'revoked',
): Promise<void> {
  let sent = 0;
  let failed = 0;
  try {
    const db = ctx.env.DB;
    const name = await orgName(db, orgId);
    if (!name) return;
    const mail = orgScimTokenEmail(baseUrl(ctx.env), name, change);
    const mailer = createEmailBindingMailer(ctx.env);
    for (const to of await readOrgAdminEmails(db, orgId)) {
      try {
        await mailer.send({ to, ...mail });
        sent++;
      } catch {
        // Provider errors can carry message content, so none is logged.
        failed++;
      }
    }
  } catch {
    // Lookup errors carry no useful detail for the log either.
    failed++;
  }
  if (failed)
    ctx.log.error('org_scim.token_mail', {
      orgId,
      code: 'SCIM_TOKEN_MAIL_FAILED',
      change,
      sent,
      failed,
    });
  else
    ctx.log.info('org_scim.token_mail', { orgId, code: 'SCIM_TOKEN_MAIL', change, sent, failed });
}
