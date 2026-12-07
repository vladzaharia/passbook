import type { AuthContext } from '../../platform/auth.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { purgeWalletArt } from '../wallet-providers/projection-art-purge.ts';
import { deletePrefix } from './mutations-assets.ts';
import { audit, authorizeTemplateMutation, storageOrg } from './mutations.ts';
import { clearTemplateCache, r2Prefix } from './registry.ts';
import { getTemplate } from './repo.ts';
import {
  deleteUploadedTemplate,
  hasTemplateHistory,
  softDeleteUploadedTemplate,
} from './repo-mutations.ts';
import { firstReference, hasLiveUse, noReferences, type UnusedReason } from './repo-unused.ts';

export type DeleteUnusedResult = { deleted: true } | { deleted: false; reason: UnusedReason };

/**
 * Removes an org's own uploaded template when nothing points at it: no pass (a bundle holds passes),
 * fork, scanner, scanning session, tag type, join link or other reference. One batch rechecks it all.
 * A template with no history is deleted with its versions; one with releases or candidates (kept
 * immutable) is marked deleted, as `removeTemplate` does. Live is refused. A template that is in use
 * is left as it is and the reason returned, so the caller may archive it. Deleting twice succeeds.
 */
export async function deleteTemplateIfUnused(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  orgId: string,
  templateId: string,
): Promise<DeleteUnusedResult> {
  const db = ctx.env.DB;
  const row = await getTemplate(db, templateId);
  if (!row || row.orgId !== orgId)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  if (row.status === 'deleted') return { deleted: true };
  if (row.origin !== 'uploaded')
    throw new ForbiddenError('Built-in templates cannot be deleted.', 'TEMPLATE_BAKED');
  const authority = await authorizeTemplateMutation(ctx, auth, row, 'templates:publish');
  if (await hasLiveUse(db, templateId))
    throw new ConflictError('The template is live.', 'TEMPLATE_LIVE');
  const used = await firstReference(db, templateId);
  if (used) return { deleted: false, reason: used };

  const extra = [noReferences(templateId)];
  const prefix = r2Prefix(await storageOrg(ctx, row), templateId);
  const history = await hasTemplateHistory(db, templateId);
  let done: boolean;
  try {
    done = history
      ? await softDeleteUploadedTemplate(ctx, row, templateId, authority, ctx.clock.now(), extra)
      : await deleteUploadedTemplate(ctx, row, templateId, authority, extra);
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'foreign_key') throw error;
    done = false;
  }
  if (!done) {
    const now = await getTemplate(db, templateId);
    if (now?.status === 'deleted' || !now) return { deleted: true };
    return { deleted: false, reason: (await firstReference(db, templateId)) ?? 'referenced' };
  }
  clearTemplateCache(ctx.env, templateId);
  await audit(ctx, auth, row, 'template.delete', { slug: row.slug });
  if (!history) await deletePrefix(ctx, prefix, authority);
  await purgeWalletArt(ctx, { templateId });
  return { deleted: true };
}
