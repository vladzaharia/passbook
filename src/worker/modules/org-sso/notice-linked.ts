import { orgSsoLinkedEmail } from '../../email/org-sso-linked.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailsOf } from '../auth/repo.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { orgName } from './repo.ts';

/** Mail every verified address of the person on a first link. Off the request path: a failure is logged, never raised. */
export async function mailOrgSsoLinked(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
): Promise<void> {
  let sent = 0;
  let failed = 0;
  try {
    const name = await orgName(ctx.env.DB, orgId);
    if (!name) return;
    const mail = orgSsoLinkedEmail(baseUrl(ctx.env), name);
    const mailer = createEmailBindingMailer(ctx.env);
    for (const row of await emailsOf(ctx.env.DB, userId)) {
      try {
        await mailer.send({ to: row.email, ...mail });
        sent++;
      } catch {
        // Provider errors can carry message content, so none is logged.
        failed++;
      }
    }
  } catch {
    failed++;
  }
  if (failed)
    ctx.log.error('org_sso.mail', {
      orgId,
      code: 'ORG_SSO_MAIL_FAILED',
      change: 'linked',
      sent,
      failed,
    });
  else
    ctx.log.info('org_sso.mail', { orgId, code: 'ORG_SSO_MAIL', change: 'linked', sent, failed });
}
