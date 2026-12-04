import type { EmailChange } from '../../../shared/copy/account.ts';
import { isUnverifiedEmail } from '../../../shared/email.ts';
import { emailChangeEmail } from '../../email/email-change.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { getPlatformSettings } from '../settings/service.ts';
import * as repo from './repo.ts';

/** Mails every other verified address of the account; a failed send is logged and never fails the change. */
export async function announceEmailChange(
  ctx: ServiceContext,
  userId: string,
  change: EmailChange,
  address: string,
): Promise<void> {
  try {
    const mailer = createEmailBindingMailer(ctx.env);
    const { 'email.senderName': fromName } = await getPlatformSettings(ctx);
    const mail = emailChangeEmail(baseUrl(ctx.env), change, address);
    for (const { email, verified_at } of await repo.emailsOf(ctx.env.DB, userId)) {
      if (email === address || verified_at === null || isUnverifiedEmail(email)) continue;
      try {
        await mailer.send({ to: email, fromName, ...mail });
      } catch (error) {
        ctx.log.error('me.email_change_notice_failed', { code: 'NOTICE_FAILED', error });
      }
    }
  } catch (error) {
    ctx.log.error('me.email_change_notice_failed', { code: 'NOTICE_FAILED', error });
  }
}
