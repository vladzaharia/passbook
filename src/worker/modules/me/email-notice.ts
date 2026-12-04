import type { EmailChange } from '../../../shared/copy/account.ts';
import { isUnverifiedEmail } from '../../../shared/email.ts';
import { emailChangeEmail } from '../../email/email-change.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { getPlatformSettings } from '../settings/service.ts';
import * as repo from './repo.ts';

/** Mails every other address of the account, and the removed one; a failed send is logged and never fails the change. */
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
    const others = (await repo.emailsOf(ctx.env.DB, userId)).map((e) => e.email);
    // The removed address is told too: it may be the person's own, taken off by someone else.
    const to = [...others.filter((e) => e !== address), ...(change === 'remove' ? [address] : [])];
    for (const email of to) {
      if (isUnverifiedEmail(email)) continue;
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
