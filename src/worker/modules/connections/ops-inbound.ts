import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { applyIncoming } from './records.ts';
import type { ConnectionRow } from './repo.ts';
import { activeLinkOfObject } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';

/**
 * The upstream object behind a link was deleted. A primary link is the pass's own record: the
 * connection's `on_missing` decides what happens to the pass. Either way the link ends `tombstoned`.
 */
export async function applyInboundDelete(
  ctx: ServiceContext,
  conn: ConnectionRow,
  object: string,
  externalId: string,
): Promise<'applied' | 'unlinked'> {
  const link = await activeLinkOfObject(ctx.env.DB, conn.id, object, externalId);
  if (!link) return 'unlinked';
  if (link.role === 'primary') {
    await applyIncoming(
      ctx,
      conn,
      externalId,
      { kind: 'missing' },
      {
        generation: conn.generation,
        credentialKeysetCommitment: await requireCredentialRefKeyset(ctx.env.DB, ctx.env),
        cause: 'connection',
        intervalMs: (conn.intervalSeconds ?? 300) * 1000,
      },
    );
  }
  await tombstoneLink(ctx, {
    orgId: conn.orgId,
    connectionId: conn.id,
    localId: link.local_id,
    externalId,
  });
  return 'applied';
}
