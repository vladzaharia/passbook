import { tenantAuthorityOf } from '../../passes/http.ts';
import { releaseTemplate } from '../../templates/release-flow.ts';
import { useBlueprint as forkBlueprint } from '../../templates/use-blueprint.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

const BLUEPRINT = 'baked:starter-stamp-card';
const KIT_TEMPLATE_NAME = 'Corner Coffee card';

/** Corner Coffee card: the Stamp card blueprint, forked into the org and released to Test only. */
export const kitBuilder: KitBuilder = {
  async build(scope) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:publish');
    const made = await forkBlueprint(ctx, auth, BLUEPRINT, { orgId, name: KIT_TEMPLATE_NAME });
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
