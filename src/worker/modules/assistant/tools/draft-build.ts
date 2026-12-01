import type { Json } from '../../../../shared/contracts/index.ts';
import { type DesignDoc, styleOf } from '../../../../shared/designer-ops/doc.ts';
import { assetsPayload } from '../../../../shared/designer-ops/images.ts';
import { AssistantOpSchema } from '../../../../shared/designer-ops/index.ts';
import { docOfVersion, versionBody } from '../../../../shared/designer-ops/version-doc.ts';
import { requireEntitled } from '../../../platform/entitlements.ts';
import { ConflictError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { asTemplate } from '../../templates/fork.ts';
import { imagesFromBinding } from '../../templates/images-binding.ts';
import { applyAll, parseOps, withBytes } from '../../templates/ops-service.ts';
import { planTemplate, slugify } from '../../templates/persist.ts';
import {
  checkVersion,
  refusedResponse,
  type VersionResponse,
} from '../../templates/version-check.ts';
import { loadRunImages } from '../images.ts';
import { loadOwned } from './read.ts';
import type { StoredDraft } from './repo-draft.ts';
import type { ToolScope } from './types.ts';

export interface BuiltDraft {
  doc: DesignDoc;
  /** The base the ops were applied to. */
  baseDoc: DesignDoc;
  /** The id and version the ops were applied to. */
  sourceId: string;
  baseVersion: string;
  blueprint: boolean;
  name: string;
  /** The blueprint's or template's own name. */
  sourceName: string;
}

type Source = Pick<StoredDraft, 'base' | 'ops' | 'assets'>;

/**
 * Applies the stored ops to their base with the shared appliers. Every op must pass `AssistantOpSchema` as written, then the full op schema,
 * `{name}` images resolve to the base's or the run's file, and a style the plan blocks is refused.
 */
export async function buildDraft(
  ctx: ServiceContext,
  scope: ToolScope,
  draft: Source,
): Promise<BuiltDraft> {
  const { base } = draft;
  if ('passId' in base) throw new Error('A pass draft has no template to build.');
  const blueprint = 'blueprintId' in base;
  const { row, v } = await loadOwned(
    ctx,
    scope,
    blueprint ? base.blueprintId : base.templateId,
    blueprint ? 'blueprint' : 'template',
    blueprint ? undefined : base.version,
  );
  const doc = docOfVersion(v);
  // The run's own images are draft files the ops point at by name (D13), read from R2 only while the run holds them.
  const assets =
    draft.assets ??
    (/image\d+\.png/.test(JSON.stringify(draft.ops))
      ? (await loadRunImages(ctx, scope.orgId, scope.runId)).map((i) => i.asset)
      : []);
  const files = await withBytes(ctx, row.id, v.version, doc.assets, draft.ops);
  const next = applyAll(doc, parseOps(draft.ops, [...files, ...assets], AssistantOpSchema));
  const style = styleOf(next.passJson, next.target);
  if (blueprint || style !== styleOf(doc.passJson, doc.target))
    await requireEntitled(ctx, scope.orgId, 'templates.stylesBlocked', style);
  const name = typeof next.manifest.name === 'string' ? next.manifest.name : row.name;
  return {
    doc: next,
    baseDoc: doc,
    sourceId: row.id,
    baseVersion: v.version,
    blueprint,
    name,
    sourceName: row.name,
  };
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
  const { row } = await loadOwned(
    ctx,
    scope,
    built.sourceId,
    built.blueprint ? 'blueprint' : 'template',
    built.baseVersion,
  );
  if (!built.blueprint) {
    const checked = await checkVersion(ctx, row, row.orgId, version, images, { dryRun: true });
    if ('refused' in checked) return refusedResponse(true, checked.refused);
    return { ...checked.base, saved: false, created: false, displayOnly: false, template: null };
  }
  // A blueprint draft is checked as the org's new template.
  if (row.status !== 'active')
    throw new ConflictError(
      'This blueprint is no longer offered. Pick another.',
      'TEMPLATE_BLUEPRINT_INACTIVE',
    );
  if (!(await planTemplate(ctx, scope.orgId, slugify(built.name))).isNew)
    throw new ConflictError(
      'A template with this name exists. Pick another name.',
      'TEMPLATE_EXISTS',
    );
  const checked = await checkVersion(
    ctx,
    row,
    scope.orgId,
    asTemplate(version, built.name),
    images,
    {
      dryRun: true,
      carry: false,
    },
  );
  if ('refused' in checked) return refusedResponse(true, checked.refused);
  return { ...checked.base, saved: false, created: true, displayOnly: false, template: null };
}
