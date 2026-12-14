import { ConflictError, NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { releaseTemplate } from '../../templates/release-flow.ts';
import { useBlueprint as forkBlueprint } from '../../templates/use-blueprint.ts';
import { learnerName, requireTest } from '../kit-support.ts';
import type { KitBuilder, PracticeScope } from '../types.ts';

/** `template` is the Corner Coffee stamp card; `template:door` is a Day pass with a check-in action, for the scanner lessons. */
const TEMPLATES: Record<string, { blueprint: string; name: string }> = {
  template: { blueprint: 'baked:starter-stamp-card', name: 'Corner Coffee kit' },
  'template:door': { blueprint: 'baked:starter-day-pass', name: 'Front door day pass' },
};
/** A concurrent fork of the same name loses on the slug index instead. */
const NAME_TAKEN = new Set(['TEMPLATE_EXISTS', 'TEMPLATE_SLUG_CONFLICT']);

/**
 * A kit template: a blueprint forked into the org and released to Test only. The stamp card's
 * name is not the one the lessons ask the learner to type (slugs are unique per org and Discard
 * only archives) and carries the person, so two learners never share a slug; any name already
 * taken (an archived kit from an earlier run, a kept one, a half-built one) takes the next
 * number, with no cap. Concurrent builds of one piece are settled by the unique practice row.
 */
export const kitBuilder: KitBuilder = {
  async build(scope, piece) {
    requireTest(scope);
    const template = TEMPLATES[piece];
    if (!template) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:publish');
    const base =
      piece === 'template:door'
        ? learnerName(scope, template.name)
        : `${template.name} ${auth.userId.slice(-6)}`;
    const made = await forkFree(scope, template.blueprint, base);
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

async function forkFree({ ctx, auth, orgId }: PracticeScope, blueprint: string, base: string) {
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} ${i}`;
    try {
      return await forkBlueprint(ctx, auth, blueprint, { orgId, name });
    } catch (error) {
      if (!(error instanceof ConflictError) || !NAME_TAKEN.has(error.code)) throw error;
    }
  }
}
