import {
  type AccessRequest,
  AccessRequestSchema,
} from '../../../shared/contracts/access-request.ts';
import { ACCESS_COPY } from '../../../shared/copy/access.ts';
import { strictEmail } from '../../../shared/email.ts';
import { accessRequestEmail } from '../../email/access-request.ts';
import { baseUrl } from '../../platform/env.ts';
import { ValidationError, zodIssues } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { storeRequest } from '../access-requests/submit.ts';
import { createEmailBindingMailer, type Mailer } from '../delivery/mailer.ts';

/** The honeypot field: a person never sees it, so a value in it is a script. */
const trapped = (input: Record<string, unknown>) =>
  typeof input.website === 'string' && input.website.trim() !== '';

/**
 * One Request access post: validates, stores the request, then mails PassBook's inbox. The honeypot answers as a success
 * without sending, the only path that does. A store failure is a 503, never a success; a missing or failed notice mail is logged only. Logs carry the purpose and field paths, never what was typed.
 */
export async function submitAccessRequest(
  ctx: ServiceContext,
  input: Record<string, unknown>,
  options: {
    mailer?: Mailer;
    /** Runs once the request is valid and real, just before the store (the site-wide limit). */
    beforeSend?: () => Promise<void>;
  } = {},
): Promise<void> {
  const { mailer, beforeSend } = options;
  const parsed = AccessRequestSchema.safeParse(input);
  if (!parsed.success) {
    const issues = zodIssues(parsed.error);
    ctx.log.info('marketing.access_invalid', {
      code: 'ACCESS_INVALID',
      fields: issues.map((issue) => issue.path),
    });
    throw new ValidationError(issues[0]?.message ?? ACCESS_COPY.invalid, issues);
  }
  // After validation, so a trap and a bad field answer alike: a script cannot tell the trap from a check.
  if (trapped(input)) {
    ctx.log.info('marketing.access_trap', { code: 'ACCESS_TRAP' });
    return;
  }
  const request: AccessRequest = parsed.data;
  await beforeSend?.();
  const stored = await storeRequest(ctx, request);
  ctx.log.info('marketing.access_stored', {
    code: 'ACCESS_STORED',
    requestId: stored.id,
    resubmit: stored.resubmit,
  });
  // The request is safe; the notice is best effort, and the Console list is the source of truth.
  const to = strictEmail((ctx.env as { ACCESS_REQUEST_EMAIL?: unknown }).ACCESS_REQUEST_EMAIL);
  const binding = (ctx.env as { EMAIL?: { send?: unknown } }).EMAIL;
  if (to === null || (!mailer && typeof binding?.send !== 'function')) {
    ctx.log.warn('marketing.access_unconfigured', { code: 'ACCESS_MAIL_UNCONFIGURED' });
    return;
  }
  // A repeat shows the stored fields, the ones the Console shows, never the newly typed ones.
  const mail = accessRequestEmail(stored.resubmit ? { ...request, ...stored.stored } : request, {
    link: `${baseUrl(ctx.env)}/admin/platform/access-requests/${stored.id}`,
    repeat: stored.resubmit ? stored.count : 0,
  });
  try {
    await (mailer ?? createEmailBindingMailer(ctx.env)).send({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      replyTo: request.email,
    });
  } catch {
    // The provider's text can echo the message; only the code is logged.
    ctx.log.warn('marketing.access_failed', { code: 'ACCESS_MAIL_FAILED', requestId: stored.id });
  }
}
