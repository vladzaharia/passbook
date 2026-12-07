import { ConflictError, NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { deleteTemplateIfUnused } from '../../templates/delete-unused.ts';
import { archiveTemplate, authorizeTemplateMutation } from '../../templates/mutations.ts';
import { loadTemplate } from '../../templates/service-access.ts';
import { templateIsLive } from '../repo.ts';
import type { PracticeKind } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
const live = () => new ConflictError('Practice item is live.', 'PRACTICE_LIVE');

/**
 * Discard deletes a practice template that nothing uses (`deleteTemplateIfUnused`: removed outright, or
 * marked deleted where releases keep history). One that something points at is archived instead.
 */
export const practiceKind: PracticeKind = {
  label: 'Practice template',
  async verify({ ctx, auth, orgId }, id) {
    const row = await loadTemplate(ctx, auth, id, orgId);
    if (row.orgId !== orgId) throw notFound();
    if (await templateIsLive(ctx.env.DB, id)) throw live();
    return { createdAt: row.createdAt, createdBy: row.createdBy };
  },
  async discard({ ctx, auth, orgId }, id) {
    await tenantAuthorityOf(ctx, auth, orgId, 'templates:publish');
    const row = await loadTemplate(ctx, auth, id, orgId);
    if (row.orgId !== orgId) throw notFound();
    if (row.status === 'archived') return;
    if (await templateIsLive(ctx.env.DB, id)) throw live();
    const removed = await deleteTemplateIfUnused(ctx, auth, orgId, id);
    if (removed.deleted) return;
    const authority = await authorizeTemplateMutation(ctx, auth, row, 'templates:publish');
    await archiveTemplate(ctx, auth, row, authority);
  },
};
