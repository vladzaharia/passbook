import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { ScanActor } from './guard.ts';
import { helpError } from './help-raise-errors.ts';
import { mailApproverCap } from './pin-only-notice.ts';

/** D16: past the hourly cap a decision is refused, audited and alerted to the org's admins (once a day). */
export async function refuseCapped(
  ctx: ServiceContext,
  actor: ScanActor,
  p: { approverId: string | null; tapperId?: string | null; used: number },
): Promise<never> {
  const { orgId } = actor;
  ctx.log.warn('scan.help.approver_limited', { orgId, code: 'HELP_APPROVER_LIMIT' });
  await recordAudit(ctx, {
    orgId,
    actorType: actor.actor.type,
    actorId: actor.actor.id,
    action: 'scan.approval.capped',
    targetType: 'scan_staff',
    targetId: p.approverId,
    detail: { approverId: p.approverId, tapperId: p.tapperId ?? null, used: p.used },
  });
  ctx.waitUntil(
    mailApproverCap(ctx, orgId).catch((error: unknown) =>
      ctx.log.error('scan.approver_cap_mail_failed', { orgId, code: 'APPROVER_CAP_MAIL', error }),
    ),
  );
  throw helpError('HELP_APPROVER_LIMIT', 'Too many approvals this hour. Ask a manager.');
}
