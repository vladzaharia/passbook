import { COPY } from '../../../shared/tours/lessons/invite-a-member/copy.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tourOfUser } from '../tours/repo.ts';

const LESSON = 'invite-a-member';

/**
 * While a person's invite lesson is running in Test, a Test-mode invitation goes only to the practice address.
 * The lesson's own wizard already sends nothing else; this keeps a stray call from reaching a real address.
 */
export async function assertPracticeAddress(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  email: string,
): Promise<void> {
  if (auth.mode !== 'test' || auth.kind !== 'session' || email === COPY.email) return;
  const lesson = await tourOfUser(ctx.env.DB, auth.userId, LESSON);
  // The lesson row names the org it runs in; another org's Test invitations are not restricted.
  if (lesson?.status === 'started' && lesson.context?.orgId === orgId)
    throw new ValidationError(
      'While the invite lesson runs, Test invitations go only to colleague@example.com. Finish or leave the lesson first.',
      [],
      'PRACTICE_ADDRESS_ONLY',
    );
}
