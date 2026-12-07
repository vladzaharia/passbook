import type { AuthContext } from '../../platform/auth.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { purgeWalletArt } from '../wallet-providers/projection-art-purge.ts';
import { audit, authorizeTemplateMutation, storageOrg } from './mutations.ts';
import { deletePrefix } from './mutations-assets.ts';
import { clearTemplateCache, r2Prefix } from './registry.ts';
import { getTemplate } from './repo.ts';
import {
  deleteUploadedTemplate,
  hasTemplateHistory,
  softDeleteUploadedTemplate,
} from './repo-mutations.ts';
import {
  firstReference,
  hasLiveUse,
  noLiveUse,
  noReferences,
  type UnusedReason,
} from './repo-unused.ts';

/** `hard`: the rows are gone. `soft`: marked deleted, with versions, releases and assets kept. */
export type DeleteUnusedResult =
  | { deleted: true; removal: 'hard' | 'soft' }
  | { deleted: false; reason: UnusedReason };

const LIVE = () => new ConflictError('The template is live.', 'TEMPLATE_LIVE');

/**
 * Removes an org's own uploaded template when nothing points at it: no pass (a bundle holds passes),
 * fork, scanner, scanning session, tag type, join link or other reference. One batch rechecks it all,
 * Live included. A template that was never released is deleted with its versions (`hard`); one with
 * releases or candidates, which stay immutable, is marked deleted as `removeTemplate` does (`soft`).
 * A template in use is left as it is and the reason returned, so the caller may archive it. Deleting
 * a soft-deleted template again succeeds as `soft`; after a hard delete it is not found.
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
  const authority = await authorizeTemplateMutation(ctx, auth, row, 'templates:publish');
  if (row.status === 'deleted') return { deleted: true, removal: 'soft' };
  if (row.origin !== 'uploaded')
    throw new ForbiddenError('Built-in templates cannot be deleted.', 'TEMPLATE_BAKED');
  if (await hasLiveUse(db, templateId)) throw LIVE();
  const used = await firstReference(db, orgId, templateId);
  if (used) return { deleted: false, reason: used };

  const extra = [noReferences(orgId, templateId), noLiveUse(templateId)];
  const prefix = r2Prefix(await storageOrg(ctx, row), templateId);
  const attempt = async (soft: boolean): Promise<boolean> => {
    try {
      return soft
        ? await softDeleteUploadedTemplate(ctx, row, templateId, authority, ctx.clock.now(), extra)
        : await deleteUploadedTemplate(ctx, row, templateId, authority, extra);
    } catch (error) {
      if (classifyD1Error(error)?.kind !== 'foreign_key') throw error;
      return false;
    }
  };
  let soft = await hasTemplateHistory(db, templateId);
  let done = await attempt(soft);
  // History that appeared after the check turns a hard delete into a soft one.
  if (!done && !soft && (await hasTemplateHistory(db, templateId))) {
    soft = true;
    done = await attempt(soft);
  }
  if (!done) {
    const after = await getTemplate(db, templateId);
    if (!after) return { deleted: true, removal: 'hard' };
    if (after.status === 'deleted') return { deleted: true, removal: 'soft' };
    if (await hasLiveUse(db, templateId)) throw LIVE();
    try {
      await authorizeTemplateMutation(ctx, auth, after, 'templates:publish');
    } catch (error) {
      if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) throw error;
      return { deleted: false, reason: 'authority_revoked' };
    }
    return {
      deleted: false,
      reason: (await firstReference(db, orgId, templateId)) ?? 'referenced',
    };
  }
  clearTemplateCache(ctx.env, templateId);
  // The delete has committed; a failed step must not report it as failed or skip the others.
  const cleanup = async (step: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      ctx.log.error('templates.delete_cleanup_failed', {
        orgId,
        templateId,
        step,
        code: 'TEMPLATE_DELETE_CLEANUP_FAILED',
        error,
      });
    }
  };
  await cleanup('audit', () => audit(ctx, auth, row, 'template.delete', { slug: row.slug }));
  if (!soft) await cleanup('r2', () => deletePrefix(ctx, prefix, authority));
  await cleanup('wallet_art', () => purgeWalletArt(ctx, { templateId }));
  return { deleted: true, removal: soft ? 'soft' : 'hard' };
}
