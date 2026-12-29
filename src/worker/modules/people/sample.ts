import type { UpdateSample } from '../../../shared/contracts/profile-decision.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileDecisionNotice } from './decision.ts';
import { notifyProjection } from './deliveries.ts';
import { profileEnabled } from './profile-rollout.ts';
import { decisionRequest } from './repo-decision-read.ts';
import { outputSubject } from './repo-outputs.ts';
import { advanceSample } from './repo-sample.ts';

// Only rotate synthetic values. The request authorizes no writes to the personal profile.
export async function updateProfileSample(
  ctx: ServiceContext,
  session: SessionAuth,
  id: string,
  body: UpdateSample,
) {
  if (session.userId !== body.expectedUserId) throw new NotFoundError();
  const row = await decisionRequest(ctx.env.DB, session, ctx.clock.now(), id, true);
  if (row?.mode !== 'test' || !['pending', 'upcoming', 'approved'].includes(row.state))
    throw new NotFoundError();
  if (row.state !== 'approved' && !profileEnabled(ctx, 'prompts', row.mode, { orgId: row.orgId }))
    throw new NotFoundError();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  if (policy.channel !== 'staff_view') throw new NotFoundError();
  const person = await outputSubject(ctx.env.DB, row);
  if (!person || person.userId !== session.userId || person.id !== row.profileId)
    throw new NotFoundError();
  if (row.revision !== body.expectedRevision || person.profileRevision !== body.sampleRevision)
    throw new ConflictError(
      'Refresh the Test profile before editing.',
      'PROFILE_DECISION_CONFLICT',
    );
  await advanceSample(ctx, session, row, policy, person.profileRevision, person.recoveryEpoch);
  ctx.waitUntil(notifyProjection(ctx, row));
  return profileDecisionNotice(ctx, session, id);
}
