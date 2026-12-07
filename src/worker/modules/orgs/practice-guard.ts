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
  email: string,
): Promise<void> {
  if (auth.mode !== 'test' || auth.kind !== 'session' || email === COPY.email) return;
  const lesson = await tourOfUser(ctx.env.DB, auth.userId, LESSON);
  if (lesson?.status === 'started')
    throw new ValidationError(
      'While the invite lesson runs, Test invitations go only to colleague@example.com. Finish or leave the lesson first.',
      [],
      'PRACTICE_ADDRESS_ONLY',
    );
}
