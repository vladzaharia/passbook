import { NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import type { PracticeKind } from '../types.ts';

/**
 * Scan as Admin is the person's own scanner, the same one the Console's Scan as Admin opens, and
 * nothing in it is practice data: it cannot be marked, and discard leaves it.
 */
export const practiceKind: PracticeKind = {
  label: 'Scan as Admin',
  async verify({ ctx, auth, orgId }) {
    await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
    // The Console's own setup is never practice data, so it cannot be marked.
    throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
  },
  async discard() {},
};
