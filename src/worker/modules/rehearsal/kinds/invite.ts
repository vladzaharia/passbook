import { isExampleAddress } from '../../../../shared/email.ts';
import { ConflictError, NotFoundError } from '../../../platform/errors.ts';
import { revokeOrgInvitation } from '../../orgs/membership-service.ts';
import { invitationOf } from '../repo.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** A practice invitation: Test mode and an example.com address only. Anything else is never found, so never revoked. */
async function practiceInvitation({ ctx, auth, orgId }: PracticeScope, id: string) {
  if (auth.mode !== 'test') throw notFound();
  const row = await invitationOf(ctx.env.DB, orgId, id);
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
};
