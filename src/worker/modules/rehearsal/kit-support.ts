import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { loadTemplate } from '../templates/service-access.ts';
import { practiceOfPiece } from './repo.ts';
import type { KitBuilder, PracticeScope } from './types.ts';

export const KIT_TEMPLATE_PIECE = 'template';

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
export async function kitTemplateId(scope: PracticeScope): Promise<string> {
  const id = await madeFirst(scope, KIT_TEMPLATE_PIECE);
  const row = await loadTemplate(scope.ctx, scope.auth, id, scope.orgId);
  if (row.orgId !== scope.orgId || row.status === 'archived')
    throw new NotFoundError('Make the practice template first.', 'PRACTICE_NOT_FOUND');
  return id;
}

const ADOPT_TRIES = 20;
const ADOPT_WAIT_MS = 100;

const NAME_RACE_CODES = new Set(['TEMPLATE_EXISTS', 'TEMPLATE_SLUG_CONFLICT']);

/** Only a name or slug taken by a concurrent build of this learner's own piece is a race; anything else is a real failure. */
function isNameRace(error: unknown): boolean {
  if (error instanceof ConflictError) return NAME_RACE_CODES.has(error.code);
  return classifyD1Error(error)?.kind === 'unique';
}

/**
 * Builds a piece; when a concurrent call (a React StrictMode double run, a second tab) took the name
 * first (TEMPLATE_EXISTS, TEMPLATE_SLUG_CONFLICT or a UNIQUE failure), waits for that call's entity and returns it as
 * `adopted` instead of failing. Every other error goes up at once.
 */
export async function buildOrAdopt(scope: PracticeScope, builder: KitBuilder, piece: string) {
  try {
    return { entity: await builder.build(scope, piece), adopted: false };
  } catch (error) {
    if (!isNameRace(error)) throw error;
    for (let i = 0; i < ADOPT_TRIES; i++) {
      const row = await practiceOfPiece(scope.ctx.env.DB, scope.orgId, scope.auth.userId, piece);
      if (row) return { entity: { kind: row.entityKind, id: row.entityId }, adopted: true };
      await new Promise((r) => setTimeout(r, ADOPT_WAIT_MS));
    }
    throw error;
  }
}
