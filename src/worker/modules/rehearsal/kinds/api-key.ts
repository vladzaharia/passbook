import { NotFoundError } from '../../../platform/errors.ts';
import { authorizeApiKeys } from '../../api-keys/access.ts';
import { reachable, revokeApiKey } from '../../api-keys/service.ts';
import type { PracticeKind } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** A practice API key: revoked (a revoked key is already discarded). Live keys are never found. */
export const practiceKind: PracticeKind = {
  label: 'Practice API key',
  async verify({ ctx, auth, orgId }, id) {
    const authority = await authorizeApiKeys(ctx, auth, orgId, 'integrations:manage');
    const key = await reachable(ctx, authority, id);
    if (key.mode !== 'test' || key.org_id !== orgId) throw notFound();
    // A key made by another key, or by no one, is not a person's practice.
    return { createdAt: key.created_at, createdBy: key.created_by_key ? null : key.created_by };
  },
  async discard({ ctx, auth, orgId }, id) {
    const authority = await authorizeApiKeys(ctx, auth, orgId, 'integrations:manage');
    const key = await reachable(ctx, authority, id);
    if (key.mode !== 'test' || key.org_id !== orgId) throw notFound();
    if (key.revoked_at !== null) return;
    await revokeApiKey(ctx, authority, id);
  },
};
