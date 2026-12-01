import type { ServiceContext } from '../../platform/service-context.ts';
import { commitOrNull, connectionGrant, connectionIs } from './repo-grants.ts';

/** The upstream object is gone: the link stays, marked, so a late event cannot write to it again. */
export async function tombstoneLink(
  ctx: ServiceContext,
  target: {
    orgId: string;
    connectionId: string;
    objectType: string;
    localId: string;
    externalId: string;
  },
): Promise<boolean> {
  const actor = { orgId: target.orgId };
  const g = connectionGrant(
    ctx,
    actor,
    'link_tombstone',
    [connectionIs({ id: target.connectionId })],
    target.connectionId,
  );
  const upd = g.update('connection_links', {
    where: {
      connection_id: target.connectionId,
      object_type: target.objectType,
      external_id: target.externalId,
      local_id: target.localId,
    },
    set: { state: 'tombstoned', updated_at: ctx.clock.now() },
    returning: ['id'],
  });
  const results = await commitOrNull(g, actor);
  return results !== null && (results[g.indexOf(upd)]?.results.length ?? 0) > 0;
}

/** Stores the digest of the fields just pushed on the link, so an inbound echo of them is recognised. */
export async function markPushed(
  ctx: ServiceContext,
  target: {
    orgId: string;
    connectionId: string;
    objectType: string;
    localId: string;
    hash: string;
  },
): Promise<boolean> {
  const actor = { orgId: target.orgId };
  const g = connectionGrant(
    ctx,
    actor,
    'link_pushed',
    [connectionIs({ id: target.connectionId })],
    target.connectionId,
  );
  const upd = g.update('connection_links', {
    where: {
      connection_id: target.connectionId,
      object_type: target.objectType,
      local_id: target.localId,
    },
    set: { last_pushed_hash: target.hash, updated_at: ctx.clock.now() },
    returning: ['id'],
  });
  const results = await commitOrNull(g, actor);
  return results !== null && (results[g.indexOf(upd)]?.results.length ?? 0) > 0;
}
