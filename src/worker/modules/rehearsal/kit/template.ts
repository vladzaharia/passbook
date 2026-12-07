import { NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { releaseTemplate } from '../../templates/release-flow.ts';
import { useBlueprint as forkBlueprint } from '../../templates/use-blueprint.ts';
import { learnerName, requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/** `template` is the Corner Coffee stamp card; `template:door` is a Day pass with a check-in action, for the scanner lessons. */
const TEMPLATES: Record<string, { blueprint: string; name: string }> = {
  template: { blueprint: 'baked:starter-stamp-card', name: 'Corner Coffee card' },
  'template:door': { blueprint: 'baked:starter-day-pass', name: 'Front door day pass' },
};

/** A kit template: a blueprint forked into the org and released to Test only. */
export const kitBuilder: KitBuilder = {
  async build(scope, piece) {
    requireTest(scope);
    const template = TEMPLATES[piece];
    if (!template) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:publish');
    const made = await forkBlueprint(ctx, auth, template.blueprint, {
      orgId,
      name: piece === 'template:door' ? learnerName(scope, template.name) : template.name,
    });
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
