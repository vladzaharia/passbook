import { ConflictError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { releaseTemplate } from '../../templates/release-flow.ts';
import { useBlueprint as forkBlueprint } from '../../templates/use-blueprint.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder, PracticeScope } from '../types.ts';

const BLUEPRINT = 'baked:starter-stamp-card';
/** Not the name the lessons ask the learner to type: slugs are unique per org and Discard only archives. */
const KIT_TEMPLATE_NAME = 'Corner Coffee kit';
/** A concurrent fork of the same name loses on the slug index instead. */
const NAME_TAKEN = new Set(['TEMPLATE_EXISTS', 'TEMPLATE_SLUG_CONFLICT']);

/**
 * Corner Coffee kit: the Stamp card blueprint, forked into the org and released to Test only. The
 * name carries the person, so two learners never share a slug; any name already taken (an archived
 * kit from an earlier run, a kept one, a half-built one) takes the next number, with no cap.
 * Concurrent builds of one piece are settled by the unique practice row, not by the name.
 */
export const kitBuilder: KitBuilder = {
  async build(scope) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:publish');
    const made = await forkFree(scope);
    if (!('id' in made) || !made.headVersion)
      throw new Error('The forked template has no version.');
    await releaseTemplate(
      ctx,
      auth,
      made.id,
      orgId,
      { version: made.headVersion, modes: ['test'] },
      {
        dryRun: false,
        scope: 'templates:publish',
        capability: 'templates:publish',
        request: false,
      },
    );
    return { kind: 'template', id: made.id };
  },
};

async function forkFree({ ctx, auth, orgId }: PracticeScope) {
  const base = `${KIT_TEMPLATE_NAME} ${auth.userId.slice(-6)}`;
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} ${i}`;
    try {
      return await forkBlueprint(ctx, auth, BLUEPRINT, { orgId, name });
    } catch (error) {
      if (!(error instanceof ConflictError) || !NAME_TAKEN.has(error.code)) throw error;
    }
  }
}
