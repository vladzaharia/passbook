import { AppError, NotFoundError } from '../../../platform/errors.ts';
import { deleteRule, requireRule } from '../../message-rules/service.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { reachesOnlyKit } from '../kit-support.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** A Test automatic message of this org; a missing, other-org or Live one is not found. */
async function testRule({ ctx, orgId }: PracticeScope, id: string) {
  try {
    const row = await requireRule(ctx, id, orgId);
    if (row.mode !== 'test') throw notFound();
    return row;
  } catch (e) {
    throw e instanceof AppError ? notFound() : e;
  }
}

/** A practice automatic message: deleted, which also cancels the runs it had scheduled. */
export const practiceKind: PracticeKind = {
  label: 'Practice automatic message',
  async verify(scope, id) {
    await tenantAuthorityOf(scope.ctx, scope.auth, scope.orgId, 'messages:manage');
    const row = await testRule(scope, id);
    await reachesOnlyKit(scope, JSON.parse(row.template_ids) as string[]);
    return {
      createdAt: row.created_at,
      createdBy: row.created_by_type === 'user' ? row.created_by_id : null,
    };
  },
  async discard(scope, id) {
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'messages:manage');
    await testRule(scope, id);
    await deleteRule(ctx, { type: 'user', id: auth.userId }, id, authority);
  },
};
