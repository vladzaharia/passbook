import { AppError, NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { getPassForWrite } from '../../passes/pass-access.ts';
import { deletePass } from '../../passes/service.ts';
import { passCreator } from '../repo.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
const scopeOf = (orgId: string) => ({
  orgId,
  mode: 'test' as const,
  principal: 'session' as const,
});

/** A Test pass of this org; a missing, other-org or Live one is not found (never another error). */
async function testPass({ ctx, orgId }: PracticeScope, id: string) {
  try {
    return await getPassForWrite(ctx.env.DB, id, scopeOf(orgId));
  } catch (e) {
    throw e instanceof AppError ? notFound() : e;
  }
}

/** A practice pass: voided, then deleted through the passes service. */
export const practiceKind: PracticeKind = {
  label: 'Practice pass',
  async verify(scope, id) {
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'passes:read');
    const pass = await testPass(scope, id);
    return { createdAt: pass.createdAt, createdBy: await passCreator(ctx.env.DB, orgId, id) };
  },
  async discard(scope, id) {
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
    await tenantAuthorityOf(ctx, auth, orgId, 'passes:read');
    await testPass(scope, id);
    await deletePass(ctx, { type: 'user', id: auth.userId }, id, scopeOf(orgId), authority);
  },
};
