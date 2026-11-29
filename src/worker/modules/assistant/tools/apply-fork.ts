import type { TemplateManifest } from '../../../../passkit/types.ts';
import type { Json } from '../../../../shared/contracts/index.ts';
import { assetsPayload } from '../../../../shared/designer-ops/images.ts';
import { versionBody } from '../../../../shared/designer-ops/version-doc.ts';
import { writePart } from '../../../platform/authority-include.ts';
import { ConflictError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import type { DeferredMemberAuthority, TemplateCapability } from '../../templates/access.ts';
import { putVersionAsset } from '../../templates/asset-storage.ts';
import { asTemplate } from '../../templates/fork.ts';
import { imagesFromBinding } from '../../templates/images-binding.ts';
import { commitVersion, planTemplate, slugify } from '../../templates/persist.ts';
import { r2Key } from '../../templates/registry.ts';
import { getVersionHashes } from '../../templates/repo-version-hashes.ts';
import { checkVersion } from '../../templates/version-check.ts';
import { requireCapability } from './authority.ts';
import type { BuiltDraft } from './draft-build.ts';
import { loadOwned } from './read.ts';
import type { ToolScope } from './types.ts';

/** The run's member as a template authority for one capability: proved again by every write it fences. */
export function memberAuthority(
  scope: ToolScope,
  capability: TemplateCapability,
): DeferredMemberAuthority {
  const { authority: a } = scope;
  return {
    kind: 'deferred',
    orgId: scope.orgId,
    membershipId: a.membershipId,
    userId: a.userId,
    userAccessRevision: a.userAccessRevision,
    orgAccessRevision: a.orgAccessRevision,
    capability,
    mode: a.mode,
  };
}

/**
 * Forks the draft into a new org template with the id made for this run. The thread's
 * `result_template_id` is written in the same batch as the template, so the two land together or not at all.
 * Another template on the name is refused, never adopted: a replay finds its own template by id.
 */
export async function forkIntoOrg(
  ctx: ServiceContext,
  scope: ToolScope,
  built: BuiltDraft,
  templateId: string,
): Promise<void> {
  const slug = slugify(built.name);
  const plan = await planTemplate(ctx, scope.orgId, slug);
  if (!plan.isNew)
    throw new ConflictError(
      'A template with this name exists. Pick another name.',
      'TEMPLATE_EXISTS',
    );
  const { row } = await loadOwned(
    ctx,
    scope,
    built.sourceId,
    built.blueprint ? 'blueprint' : 'template',
    built.baseVersion,
  );
  const body = versionBody(built.doc, {});
  const version = {
    passJson: body.passJson,
    manifest: body.manifest as Record<string, Json>,
    assets: assetsPayload(built.doc.assets),
  };
  const checked = await checkVersion(
    ctx,
    row,
    scope.orgId,
    asTemplate(version, built.name),
    imagesFromBinding(ctx.env.IMAGES, ctx.log),
    { dryRun: false, carry: false },
  );
  if ('refused' in checked)
    throw new ConflictError('The template does not pass its checks.', 'AI_APPLY_REFUSED');
  const { analysis, report } = checked;
  const assets = [];
  for (const a of analysis.assets) {
    const key = r2Key(scope.orgId, templateId, analysis.version, a.name);
    const bytes = analysis.files.get(a.name);
    if (!bytes) throw new Error(`Missing file ${a.name}`);
    await requireCapability(ctx, scope.orgId, scope.authority);
    await putVersionAsset(ctx, key, bytes);
    assets.push({ ...a, source: { kind: 'r2' as const, key } });
  }
  const author = memberAuthority(scope, 'templates:author');
  const hashes = await getVersionHashes(ctx.env.DB, row.id, built.baseVersion);
  await commitVersion(ctx, {
    plan: { templateId, isNew: true, existing: null },
    orgId: scope.orgId,
    slug,
    name: analysis.manifest.name,
    description: analysis.manifest.description ?? null,
    createdBy: author.userId,
    authorities: [author],
    deferred: true,
    source: {
      id: row.id,
      orgId: row.orgId,
      version: built.baseVersion,
      ...(row.orgId ? { authority: author } : {}),
    },
    ...(built.blueprint ? { sourceBlueprint: row.id } : {}),
    lineage: {
      upstreamId: row.id,
      create: true,
      bases: [
        {
          upstreamVersion: built.baseVersion,
          contentHash: hashes?.contentHash ?? null,
          via: 'fork' as const,
          parentVersion: null,
          inferred: false,
        },
      ],
    },
    also: {
      tables: ['ai_threads'],
      parts: [
        writePart(
          `UPDATE ai_threads SET result_template_id = ?
         WHERE id = (SELECT thread_id FROM ai_runs WHERE id = ? AND org_id = {org})
           AND org_id = {org} AND result_template_id IS NULL AND {grant}`,
          [templateId, scope.runId],
        ),
      ],
    },
    body: {
      version: analysis.version,
      manifest: analysis.manifest as TemplateManifest,
      passJson: analysis.passJson,
      assets,
      report,
      styles: analysis.styles,
    },
  });
}
