import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { appliedBranding, readBranding, tenantPassJson } from '../passes/branding.ts';
import { depsOf } from '../passes/deps.ts';
import { passArt } from '../passes/pass-art.ts';
import type { Pass } from '../passes/repo.ts';
import type { AssetRow } from '../passes/repo-history-assets.ts';

/**
 * The composed artwork the signed pass carries (holder photo or fallback over the template's art),
 * so the pass page, the preview and the email show what Wallet shows. Empty for a template with no
 * `art` block, or a pass with its own uploaded artwork.
 */
export async function composedArt(
  ctx: ServiceContext,
  pass: Pass,
  template: ResolvedTemplate,
  org: { name: string; branding: unknown } | null,
  photo: AssetRow | null,
  overrides: readonly AssetRow[],
): Promise<AssetRow[]> {
  if (!template.manifest.art) return [];
  const branding = appliedBranding(readBranding(org?.branding), template.manifest);
  const branded = {
    ...template,
    passJson: tenantPassJson(template.passJson, org?.name ?? '', branding),
  };
  const who = { orgId: pass.orgId, passId: pass.id, personalization: pass.personalization };
  return passArt(ctx, who, branded, depsOf(ctx.env).registry, photo, overrides);
}
