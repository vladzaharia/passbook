import type { ConnectionLinkedPort } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { countLinkedSeen, listLinkedRefsAfter, listUnseenRefsAfter } from './repo-linked.ts';

/** The refs of one connection's passes that a snapshot source may have dropped; scoped to its org. */
export function linkedPort(
  ctx: ServiceContext,
  binding: { orgId: string; connectionId: string; includeFlagged: boolean },
): ConnectionLinkedPort {
  return {
    refs: (after, limit) =>
      listLinkedRefsAfter(
        ctx.env.DB,
        binding.orgId,
        binding.connectionId,
        after,
        limit,
        binding.includeFlagged,
      ),
    unseen: (after, limit, since) =>
      listUnseenRefsAfter(
        ctx.env.DB,
        binding.orgId,
        binding.connectionId,
        after,
        limit,
        since,
        binding.includeFlagged,
      ),
    counts: (since, before) =>
      countLinkedSeen(
        ctx.env.DB,
        binding.orgId,
        binding.connectionId,
        since,
        before,
        binding.includeFlagged,
      ),
  };
}
