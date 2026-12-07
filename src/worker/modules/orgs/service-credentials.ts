import { REVOKE_LOOKBACK_MS } from '../../../shared/contracts/orgs.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor, recordAudit } from '../audit/service.ts';
import { revokeAllForUser } from '../auth/sessions.ts';
import { ringCancelledJobs } from '../scan/device-job-cancel.ts';
import { kickScreen } from '../scan/live.ts';
import { credentialsSince, revokeOrgCredentialsSince } from './repo-credentials.ts';
import type { OrgAdmin } from './repo-org-writes.ts';
import { requireOrg } from './service.ts';

/**
 * Ends what a suspended org gained since `since` (at most 90 days back): keys, scanners, invitations, memberships and
 * their sessions, plus staff added or given a PIN since, and every pending pair code; webhooks changed since then pause. Idempotent, so a repeat finishes what is left.
 */
export async function revokeCredentialsSince(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  requestedSince: number,
  admin: OrgAdmin,
) {
  const now = ctx.clock.now();
  const since = Math.min(requestedSince, now);
  // The server's clock bounds the window: a browser a few minutes fast must not fail the call.
  if (since < now - REVOKE_LOOKBACK_MS)
    throw new ValidationError('Pick a time within the last 90 days.');
  const org = await requireOrg(ctx, orgId);
  if (org.status !== 'suspended')
    throw new ConflictError('Suspend the organization first.', 'ORG_NOT_SUSPENDED');
  const { userIds, scanners, connections } = await credentialsSince(ctx.env.DB, orgId, since);
  const { counts, cancelled } = await revokeOrgCredentialsSince(
    ctx,
    orgId,
    since,
    scanners,
    admin,
    {
      ...auditActor(actor),
      orgId,
      action: 'org.credentials.revoke',
      targetType: 'org',
      targetId: orgId,
      detail: { since },
    },
  );
  await ringCancelledJobs(ctx, cancelled);
  let sessions = 0;
  for (const id of userIds) sessions += await revokeAllForUser(ctx, id, admin.sessionId);
  await recordAudit(ctx, {
    ...auditActor(actor),
    orgId,
    action: 'org.credentials.revoke',
    targetType: 'org',
    targetId: orgId,
    detail: { since, ...counts, sessions },
  });
  await Promise.all(scanners.map((s) => kickScreen(ctx, orgId, s.mode, s.id)));
  ctx.log.info('orgs.credentials_revoked', { orgId, ...counts, sessions });
  return { ...counts, sessions, connections };
}
