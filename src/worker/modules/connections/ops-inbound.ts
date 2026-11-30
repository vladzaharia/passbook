import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { type Applied, type ApplyIncomingOptions, applyIncoming } from './records.ts';
import type { ConnectionRow } from './repo.ts';
import { activePrimaryLink } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';

/**
 * The upstream record behind a pass was deleted: the connection's `on_missing` decides what happens
 * to the pass, and its primary link ends `tombstoned`, so a late event cannot write to it again.
 */
export async function applyInboundDelete(
  ctx: ServiceContext,
  conn: ConnectionRow,
  ref: string,
  options?: ApplyIncomingOptions,
): Promise<Applied> {
  const result = await applyIncoming(
    ctx,
    conn,
    ref,
    { kind: 'missing' },
    options ?? {
      generation: conn.generation,
      credentialKeysetCommitment: await requireCredentialRefKeyset(ctx.env.DB, ctx.env),
      cause: 'connection',
      intervalMs: (conn.intervalSeconds ?? 300) * 1000,
    },
  );
  if (result.outcome === 'fenced' || result.staleCode) return result;
  const link = await activePrimaryLink(ctx.env.DB, conn.orgId, conn.id, ref);
  if (link) {
    await tombstoneLink(ctx, {
      orgId: conn.orgId,
      connectionId: conn.id,
      objectType: link.object_type,
      localId: link.local_id,
      externalId: ref,
    });
  }
  return result;
}
