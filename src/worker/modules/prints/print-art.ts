import { printArtSlot } from '../../../passkit/template/paper-assets.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { depsOf } from '../passes/deps.ts';
import type { Pass } from '../passes/repo-map.ts';
import type { PublicAsset } from '../public/service.ts';

/** Print art is private to the printed ticket: it opens only under the capability of the print page or preview. */
export const PRINT_ART_HEADERS = {
  'content-type': 'image/png',
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

/**
 * A `print-*` file of the pass's own template. The caller has proved the page's capability for this
 * pass; any other name, and any file the template does not hold, is a plain 404.
 */
export async function openPrintArt(
  ctx: ServiceContext,
  pass: Pass,
  name: string,
): Promise<PublicAsset> {
  const missing = () => new NotFoundError('Image not found.', 'ASSET_NOT_FOUND');
  if (!printArtSlot(name)) throw missing();
  const template = await resolveTemplate(ctx, pass.orgId, pass.templateId, pass.templateVersion);
  const entry = template.assets.find((a) => a.name === name);
  if (!entry) throw missing();
  return {
    body: await depsOf(ctx.env).registry.openAsset(template, name),
    etag: `"${entry.sha1 || `${template.version}-${name}`}"`,
  };
}
