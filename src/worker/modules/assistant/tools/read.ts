import { NotFoundError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { getTemplate as getTemplateRow, getVersion } from '../../templates/repo.ts';
import { templateVisibleToOrg } from '../../templates/repo-list.ts';
import { syncBakedTemplates } from '../../templates/sync.ts';
import { requireCapability } from './authority.ts';
import { toolData } from './results.ts';
import type { ToolResult, ToolScope } from './types.ts';

const notFound = () => new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');

/**
 * The template row and its newest version, read for the run's org under its deferred authority (no session
 * exists). The capability is proved first. A row outside the org (another tenant's, one not offered to it,
 * or a blueprint where a template is wanted) is "not found", never "forbidden": ids are not probeable.
 */
export async function loadOwned(
  ctx: ServiceContext,
  scope: ToolScope,
  id: string,
  want: 'template' | 'blueprint',
  pinned?: string,
) {
  await requireCapability(ctx, scope.orgId, scope.authority);
  await syncBakedTemplates(ctx);
  const row = await getTemplateRow(ctx.env.DB, id);
  if (!row || row.status === 'deleted') throw notFound();
  if (
    want === 'blueprint'
      ? !row.blueprint || row.status !== 'active'
      : row.blueprint || row.orgId !== scope.orgId
  )
    throw notFound();
  if (row.orgId !== scope.orgId && !(await templateVisibleToOrg(ctx.env.DB, row.id, scope.orgId)))
    throw notFound();
  const version = pinned ?? row.activeVersion ?? row.headVersion;
  const v = version ? await getVersion(ctx.env.DB, row.id, version) : null;
  if (!v) throw notFound();
  return { row, v };
}

async function read(
  ctx: ServiceContext,
  scope: ToolScope,
  id: string,
  want: 'template' | 'blueprint',
): Promise<ToolResult> {
  const { row, v } = await loadOwned(ctx, scope, id, want);
  return toolData(want === 'blueprint' ? 'blueprint' : 'org_template', {
    id: row.id,
    name: row.name,
    version: v.version,
    passJson: v.passJson,
    manifest: v.manifest,
    assets: v.assets.map((a) => a.name),
  });
}

export const getBlueprint = (ctx: ServiceContext, scope: ToolScope, id: string) =>
  read(ctx, scope, id, 'blueprint');

export function getTemplate(ctx: ServiceContext, scope: ToolScope, id: string | undefined) {
  const target = id ?? scope.templateId;
  if (!target) throw notFound();
  return read(ctx, scope, target, 'template');
}
