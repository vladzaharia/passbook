import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';
import type { DecisionRequest } from './repo-decision-read.ts';

export async function advanceSample(
  ctx: ServiceContext,
  session: SessionAuth,
  row: DecisionRequest,
  policy: ProfileSharingPolicy,
  revision: number,
  epoch: number,
) {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  const g = grant(ctx, {
    purpose: 'org_mode.profile.sample',
    target: row.passId,
    tables: ['test_people'],
    principal: {
      kind: 'profile',
      userId: session.userId,
      sessionIdHash: session.sessionId,
      orgId: row.orgId,
      mode: 'test',
      passId: row.passId,
      ownerGeneration: row.ownerGeneration,
      existingRelationship: {
        id: row.relationshipId,
        requestId: row.id,
        familyId: policy.familyId,
        recipientId: policy.recipientId,
        action: policy.action,
        generation: row.relationshipGeneration,
        subjectId: row.subjectId,
        linkId: row.linkId,
        profileId: row.profileId,
      },
    },
    checks: [
      rawCheck('stale', guard.sql, guard.params),
      rowIs('profile_requests', row.id, {
        revision: row.revision,
        state: row.state,
        pass_id: row.passId,
      }),
    ],
    codes: { stale: 'PROFILE_DECISION_CONFLICT', lineage: 'PROFILE_DECISION_CONFLICT' },
  });
  g.update('test_people', {
    where: {
      id: row.profileId,
      user_id: session.userId,
      status: 'active',
      profile_revision: revision,
      recovery_epoch: epoch,
    },
    set: {},
    inc: ['profile_revision'],
    require: 'one',
  });
  await g.commit();
}
