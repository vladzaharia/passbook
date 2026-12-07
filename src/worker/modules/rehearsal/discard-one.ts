import type { PracticeFailCode } from '../../../shared/contracts/rehearsal.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import { kindOf, type PracticeRegistry } from './registry.ts';
import type { PracticeRow } from './repo.ts';
import type { PracticeScope } from './types.ts';

/** Null when the entity is gone (discarded now or before); otherwise the stable code of why not. */
export async function discardOne(
  scope: PracticeScope,
  registry: PracticeRegistry,
  row: PracticeRow,
): Promise<PracticeFailCode | null> {
  const kind = await kindOf(registry, row.entityKind);
  if (!kind) return 'FAILED';
  try {
    await kind.discard(scope, row.entityId);
    return null;
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    if (e instanceof AppError) {
      scope.ctx.log.warn('practice.discard_failed', { orgId: scope.orgId, code: e.code });
      if (e.code === 'PRACTICE_LIVE') return 'LIVE';
      return e.status === 409 ? 'IN_USE' : 'FAILED';
    }
    scope.ctx.log.error('practice.discard_failed', {
      orgId: scope.orgId,
      code: 'PRACTICE_DISCARD',
    });
    return 'FAILED';
  }
}
