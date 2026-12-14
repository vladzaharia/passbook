import { NotFoundError } from '../../platform/errors.ts';
import { loadTemplate } from '../templates/service-access.ts';
import { practiceOfPiece } from './repo.ts';
import type { PracticeScope } from './types.ts';

export const KIT_TEMPLATE_PIECE = 'template';

/** A name the learner's own: two learners in one org each get their own door template and session. */
export const learnerName = (scope: PracticeScope, name: string) =>
  `${name} ${scope.auth.userId.slice(-4)}`;

/** Each builder re-checks Test itself: it never trusts the caller of `build`. */
export function requireTest({ auth }: PracticeScope): void {
  if (auth.mode !== 'test')
    throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
}

/**
 * The id of this person's kit piece, which must be made first (pieces build in the order the lesson
 * names them). A piece whose entity is gone counts as missing.
 */
export async function madeFirst(scope: PracticeScope, piece: string): Promise<string> {
  const row = await practiceOfPiece(scope.ctx.env.DB, scope.orgId, scope.auth.userId, piece);
  if (!row) throw new NotFoundError('Make the practice template first.', 'PRACTICE_NOT_FOUND');
  return row.entityId;
}

/** The kit template of this person in this org; refuses another org's or a missing one. */
export async function kitTemplateId(
  scope: PracticeScope,
  piece = KIT_TEMPLATE_PIECE,
): Promise<string> {
  const id = await madeFirst(scope, piece);
  const row = await loadTemplate(scope.ctx, scope.auth, id, scope.orgId);
  if (row.orgId !== scope.orgId || row.status === 'archived')
    throw new NotFoundError('Make the practice template first.', 'PRACTICE_NOT_FOUND');
  return id;
}

/**
 * A message may be practice only if it reaches the person's own kit template and no single pass, so a
 * colleague's template or the org's real Test template never counts or gets marked.
 */
export async function reachesOnlyKit(
  scope: PracticeScope,
  templateIds: readonly string[],
  passIds: readonly string[] = [],
): Promise<void> {
  const kit = await practiceOfPiece(
    scope.ctx.env.DB,
    scope.orgId,
    scope.auth.userId,
    KIT_TEMPLATE_PIECE,
  );
  if (
    !kit ||
    passIds.length > 0 ||
    templateIds.length === 0 ||
    templateIds.some((t) => t !== kit.entityId)
  )
    throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
}
