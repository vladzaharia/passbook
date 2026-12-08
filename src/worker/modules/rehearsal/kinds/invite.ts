import { isExampleAddress } from '../../../../shared/email.ts';
import { AppError, ConflictError, NotFoundError } from '../../../platform/errors.ts';
import { revokeOrgInvitation } from '../../orgs/membership-service.ts';
import { examplePendingBy, practiceInvitationOf } from '../../orgs/practice-invitations.ts';
import { lessonKeptAt, lessonStampAt } from '../repo.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
const LESSON = 'invite-a-member';

/** A practice invitation: Test mode and an example.com address only. Anything else is never found, so never revoked. */
async function practiceInvitation({ ctx, auth, orgId }: PracticeScope, id: string) {
  if (auth.mode !== 'test') throw notFound();
  const row = await practiceInvitationOf(ctx, orgId, id);
  if (!row || !isExampleAddress(row.email)) throw notFound();
  return row;
}

/** A practice invitation to an example.com address: revoked on Discard, through the members service. */
export const practiceKind: PracticeKind = {
  label: 'Practice invitation',
  async verify(scope, id) {
    const row = await practiceInvitation(scope, id);
    return { createdAt: row.createdAt, createdBy: row.createdBy };
  },
  async discard(scope, id) {
    const row = await practiceInvitation(scope, id);
    if (row.revokedAt !== null) return;
    if (row.acceptedAt !== null)
      throw new ConflictError('That invitation was accepted.', 'PRACTICE_IN_USE');
    await revokeOrgInvitation(scope.ctx, scope.auth, scope.orgId, id);
  },
  /** Every pending example.com invitation this person sent since the lesson started, marked or not. */
  async sweep(scope) {
    const { ctx, auth, orgId } = scope;
    if (auth.mode !== 'test') return { discarded: 0, failed: 0 };
    const since = await lessonStampAt(ctx.env.DB, auth.userId, LESSON);
    if (since === null) return { discarded: 0, failed: 0 };
    // What the learner chose to Keep is theirs now: only invitations made after that are swept.
    const kept = (await lessonKeptAt(ctx.env.DB, orgId, auth.userId, LESSON)) ?? 0;
    let discarded = 0;
    let failed = 0;
    for (const id of await examplePendingBy(ctx, orgId, auth.userId, Math.max(since, kept + 1))) {
      try {
        await revokeOrgInvitation(ctx, auth, orgId, id);
        discarded += 1;
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        // Already revoked or accepted since the list was read: nothing left to discard.
        if (e.code === 'MEMBERSHIP_CONFLICT') continue;
        ctx.log.warn('practice.discard_failed', { orgId, code: e.code });
        failed += 1;
      }
    }
    return { discarded, failed };
  },
};
