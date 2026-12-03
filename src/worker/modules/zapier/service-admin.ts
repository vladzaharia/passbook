import type { Actor } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ConnectionAuthority } from '../connections/access.ts';
import { fenceOf } from '../webhooks/access.ts';
import { getEndpoint } from '../webhooks/repo-endpoints.ts';
import { auditEndpoint, commitEndpoint, notFound, webhookGrant } from '../webhooks/service.ts';
import { hostOf } from '../webhooks/url.ts';

/**
 * An admin removes one hook of a Zapier connection: how a hook made with a leaked key goes away. The hook must be
 * owned by this very connection in the principal's own org and mode; anything else reads as not found and writes
 * nothing. The Zap stays on in Zapier and stops getting events.
 */
export async function removeOwnedHook(
  ctx: ServiceContext,
  actor: Actor,
  authority: ConnectionAuthority,
  connection: { id: string; orgId: string; connectorType: string },
  hookId: string,
): Promise<void> {
  const access = { authority, canManage: true };
  const own =
    connection.connectorType === 'zapier' && connection.orgId === authority.orgId
      ? await getEndpoint(ctx.env.DB, fenceOf(access), hookId)
      : null;
  if (own?.ownerConnectionId !== connection.id) throw notFound();
  const g = webhookGrant(ctx, access, 'owned.admin_delete');
  g.delete('webhook_endpoints', {
    where: { id: hookId, owner_connection_id: connection.id },
    require: 'one',
    returning: ['id'],
  });
  auditEndpoint(ctx, g, actor, access, 'webhook.endpoint.delete', hookId, {
    host: hostOf(own.url),
    owner: connection.id,
    by: 'admin',
  });
  await commitEndpoint(g);
  ctx.log.info('zapier.hook_removed', { orgId: authority.orgId, endpointId: hookId });
}
