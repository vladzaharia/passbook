import { TemplateListSchema } from '../../../../shared/contracts/templates.ts';
import { templateKeys } from '../../../admin/templates/keys.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

const HOLDS_ROWS = new Set(['list', 'pages', 'detail']);

/** Templates: the cached lists and details, and a fresh list of the organization's first 200. */
export const adapter = createAdapter({
  kind: 'template',
  roots: [templateKeys.all],
  accept: (key) => HOLDS_ROWS.has(String(key[2])),
  // A built-in template has no org; it is not something the lesson's person made.
  rowOk: (row) => row.orgId !== null,
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/templates', TemplateListSchema, { query: { orgId, limit: 200 }, signal }),
});
