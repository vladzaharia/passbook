import type { z } from 'zod';
import type { SecurityNoticeSchema } from '../../../shared/contracts/orgs.ts';
import type { Actor } from '../../platform/context.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor, recordAudit } from '../audit/service.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { securityNoticeEmail } from './security-notice-email.ts';
import { requireOrg } from './service.ts';

/**
 * Mails every admin of the org a notice written by a platform admin. The audit row records counts, not the text or
 * the addresses. A failed send is logged by org and counted; the rest still go.
 */
export async function sendSecurityNotice(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  input: z.infer<typeof SecurityNoticeSchema>,
): Promise<{ sent: number; failed: number }> {
  await requireOrg(ctx, orgId);
  const mailer = createEmailBindingMailer(ctx.env);
  const message = securityNoticeEmail(baseUrl(ctx.env), input.subject, input.body);
  let sent = 0;
  let failed = 0;
  for (const to of await readOrgAdminEmails(ctx.env.DB, orgId)) {
    try {
      await mailer.send({ to, ...message });
      sent += 1;
    } catch {
      // Provider errors can carry message content, so none is logged.
      failed += 1;
      ctx.log.error('orgs.security_notice_failed', { orgId, code: 'ORG_SECURITY_NOTICE_FAILED' });
    }
  }
  // The mail has gone: a failed audit write is logged, not thrown, so a retry cannot send the notice twice.
  try {
    await recordAudit(ctx, {
      ...auditActor(actor),
      orgId,
      action: 'org.security_notice',
      targetType: 'org',
      targetId: orgId,
      detail: { sent, failed },
    });
  } catch {
    ctx.log.error('orgs.security_notice_audit_failed', {
      orgId,
      code: 'ORG_SECURITY_NOTICE_AUDIT',
    });
  }
  return { sent, failed };
}
