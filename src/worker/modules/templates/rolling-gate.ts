import type { TemplateManifest } from '../../../passkit/types.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { FeatureNotIncludedError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getVersion } from './repo.ts';

const rollingOf = (manifest: TemplateManifest | undefined): string =>
  JSON.stringify(manifest?.scan?.rolling ?? null);

/**
 * Saving `scan.rolling` needs `passes.rolling` (badge-login D10). Only a new or changed setting is refused,
 * so an org past a downgrade can still edit the rest of a rolling template; promote to Live re-checks it
 * (`versionFeatures`). Test is waived, as the designer's plan gate is.
 */
export async function assertRollingEntitled(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  template: { id: string; orgId: string | null },
  manifest: TemplateManifest,
  parentVersion: string | null | undefined,
): Promise<void> {
  if (manifest.scan?.rolling === undefined || !template.orgId) return;
  const parent = parentVersion ? await getVersion(ctx.env.DB, template.id, parentVersion) : null;
  if (parent && rollingOf(parent.manifest) === rollingOf(manifest)) return;
  if (await entitledIn(ctx, template.orgId, 'passes.rolling', modeOf(auth))) return;
  throw new FeatureNotIncludedError('passes.rolling', featureNotIncluded('passes.rolling'));
}
