import type { platformAdminGrantedEmail } from '../../email/platform-admin-granted.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { adminEmails } from './repo-platform-admin.ts';

/** Everyone who must hear of a change: every live admin, and `also` (the one just removed). */
export async function mailAdmins(
  ctx: ServiceContext,
  mail: ReturnType<typeof platformAdminGrantedEmail>,
  also: string[] = [],
): Promise<void> {
  const mailer = createEmailBindingMailer(ctx.env);
  let failed = 0;
  for (const to of new Set([...(await adminEmails(ctx.env.DB)), ...also])) {
    try {
      await mailer.send({ to, ...mail });
    } catch {
      // Provider errors can carry message content, so none is logged.
      failed++;
    }
  }
  if (failed)
    ctx.log.error('idp.platform_admin_mail', { code: 'PLATFORM_ADMIN_MAIL_FAILED', failed });
}
