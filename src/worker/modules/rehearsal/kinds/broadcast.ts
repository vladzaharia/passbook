import { AppError, NotFoundError } from '../../../platform/errors.ts';
import { requireBroadcast } from '../../broadcasts/guards.ts';
import { cancelBroadcast } from '../../broadcasts/service.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { reachesOnlyKit } from '../kit-support.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
const scopeOf = (orgId: string) => ({
  orgId,
  mode: 'test' as const,
  principal: 'session' as const,
});

/** A Test message of this org; a missing, other-org or Live one is not found (never another error). */
async function testMessage({ ctx, orgId }: PracticeScope, id: string) {
  try {
    const row = await requireBroadcast(ctx, id, scopeOf(orgId));
    if (row.mode !== 'test') throw notFound();
    return row;
  } catch (e) {
    throw e instanceof AppError ? notFound() : e;
  }
}

/**
 * A practice message: a draft or scheduled one is cancelled so it never sends. One already sent stays as
 * history (its passes are discarded with the kit), so discard finds nothing to undo.
 */
export const practiceKind: PracticeKind = {
  label: 'Practice message',
  async verify(scope, id) {
    await tenantAuthorityOf(scope.ctx, scope.auth, scope.orgId, 'messages:manage');
    const row = await testMessage(scope, id);
    const target = JSON.parse(row.target) as { templateIds?: string[]; passIds?: string[] };
    await reachesOnlyKit(scope, target.templateIds ?? [], target.passIds ?? []);
    return {
      createdAt: row.created_at,
      createdBy: row.created_by_type === 'user' ? row.created_by_id : null,
    };
  },
  async discard(scope, id) {
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'messages:manage');
    const row = await testMessage(scope, id);
    if (row.state !== 'draft' && row.state !== 'scheduled') return;
    if (row.kind === 'change') await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
    await cancelBroadcast(ctx, { type: 'user', id: auth.userId }, id, {
      ...scopeOf(orgId),
      canChange: true,
      authority,
    });
  },
};
