import type { Json } from '../../../../shared/contracts/index.ts';
import { type DesignDoc, styleOf } from '../../../../shared/designer-ops/doc.ts';
import { assetsPayload } from '../../../../shared/designer-ops/images.ts';
import { docOfVersion, versionBody } from '../../../../shared/designer-ops/version-doc.ts';
import { requireEntitled } from '../../../platform/entitlements.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { imagesFromBinding } from '../../templates/images-binding.ts';
import { applyAll, parseOps, withBytes } from '../../templates/ops-service.ts';
import { checkBlueprintDraft } from '../../templates/use-blueprint.ts';
import {
  checkVersion,
  refusedResponse,
  type VersionResponse,
} from '../../templates/version-check.ts';
import { loadOwned } from './read.ts';
import type { StoredDraft } from './repo-draft.ts';
import type { ToolScope } from './types.ts';

export interface BuiltDraft {
  doc: DesignDoc;
  /** The id and version the ops were applied to. */
  sourceId: string;
  baseVersion: string;
  blueprint: boolean;
  name: string;
}

type Source = Pick<StoredDraft, 'base' | 'ops' | 'assets'>;

/**
 * Applies the stored ops to their base with the shared appliers. The full op schema validates every op,
 * `{name}` images resolve to the base's or the run's file, and a style the plan blocks is refused.
 */
export async function buildDraft(
  ctx: ServiceContext,
  scope: ToolScope,
  draft: Source,
): Promise<BuiltDraft> {
  const { base } = draft;
  const blueprint = 'blueprintId' in base;
  const { row, v } = await loadOwned(
    ctx,
    scope,
    blueprint ? base.blueprintId : base.templateId,
    blueprint ? 'blueprint' : 'template',
    blueprint ? undefined : base.version,
  );
  const doc = docOfVersion(v);
  const files = await withBytes(ctx, row.id, v.version, doc.assets, draft.ops);
  const next = applyAll(doc, parseOps(draft.ops, [...files, ...(draft.assets ?? [])]));
  const style = styleOf(next.passJson, next.target);
  if (blueprint || style !== styleOf(doc.passJson, doc.target))
    await requireEntitled(ctx, scope.orgId, 'templates.stylesBlocked', style);
  const name = typeof next.manifest.name === 'string' ? next.manifest.name : row.name;
  return { doc: next, sourceId: row.id, baseVersion: v.version, blueprint, name };
}

/** The dry-run check of a built draft: the report and the pass the sample input builds. Saves nothing. */
export async function validateDraft(
  ctx: ServiceContext,
  scope: ToolScope,
  built: BuiltDraft,
): Promise<VersionResponse> {
  const images = imagesFromBinding(ctx.env.IMAGES, ctx.log);
  const body = versionBody(built.doc, { dryRun: true });
  const version = {
    passJson: body.passJson,
    manifest: body.manifest as Record<string, Json>,
    assets: assetsPayload(built.doc.assets),
  };
  if (built.blueprint)
    return checkBlueprintDraft(
      ctx,
      scope.auth,
      built.sourceId,
      { orgId: scope.orgId, name: built.name, version, baseVersion: built.baseVersion },
      images,
    );
  const { row } = await loadOwned(ctx, scope, built.sourceId, 'template', built.baseVersion);
  const checked = await checkVersion(ctx, row, row.orgId, version, images, { dryRun: true });
  if ('refused' in checked) return refusedResponse(true, checked.refused);
  return { ...checked.base, saved: false, created: false, displayOnly: false, template: null };
}
