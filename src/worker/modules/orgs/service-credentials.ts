import { REVOKE_LOOKBACK_MS } from '../../../shared/contracts/orgs.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { revokeUserSessions } from '../auth/repo-sessions.ts';
import { credentialsSince, revokeOrgCredentialsSince } from './repo-credentials.ts';
import type { OrgAdmin } from './repo-org-writes.ts';
import { requireOrg } from './service.ts';

/**
 * Ends what a suspended org gained since `since` (at most 90 days back): keys, scanners, invitations, memberships and
 * their sessions; webhooks changed since then pause. Idempotent, so a repeat finishes what is left.
 */
export async function revokeCredentialsSince(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  since: number,
  admin: OrgAdmin,
) {
  const now = ctx.clock.now();
  if (since > now || since < now - REVOKE_LOOKBACK_MS)
    throw new ValidationError('Pick a time within the last 90 days.');
  const org = await requireOrg(ctx, orgId);
  if (org.status !== 'suspended')
    throw new ConflictError('Suspend the organization first.', 'ORG_NOT_SUSPENDED');
  const { userIds, connections } = await credentialsSince(ctx.env.DB, orgId, since);
  const counts = await revokeOrgCredentialsSince(ctx, orgId, since, admin, {
    ...auditActor(actor),
    orgId,
    action: 'org.credentials.revoke',
    targetType: 'org',
    targetId: orgId,
    detail: { since },
  });
  let sessions = 0;
  for (const id of userIds)
    sessions += await revokeUserSessions(ctx.env.DB, id, now, admin.sessionId);
  ctx.log.info('orgs.credentials_revoked', { orgId, ...counts, sessions });
  return { ...counts, sessions, connections };
}
