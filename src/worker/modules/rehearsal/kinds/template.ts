import { NotFoundError } from '../../../platform/errors.ts';
import { archiveTemplate, authorizeTemplateMutation } from '../../templates/mutations.ts';
import { loadTemplate } from '../../templates/service-access.ts';
import type { PracticeKind } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/**
 * A practice template is archived, not deleted: saved versions and releases cannot be removed, and
 * a release reaches Test and Live. The finish card says Archived. RH0's `deleteTemplateIfUnused`
 * replaces the archive.
 */
export const practiceKind: PracticeKind = {
  label: 'Practice template',
  async verify({ ctx, auth, orgId }, id) {
    const row = await loadTemplate(ctx, auth, id, orgId);
    if (row.orgId !== orgId) throw notFound();
    return { createdAt: row.createdAt };
  },
  async discard({ ctx, auth, orgId }, id) {
    const row = await loadTemplate(ctx, auth, id, orgId);
    if (row.orgId !== orgId) throw notFound();
    if (row.status === 'archived') return;
    const authority = await authorizeTemplateMutation(ctx, auth, row, 'templates:publish');
    await archiveTemplate(ctx, auth, row, authority);
  },
};
