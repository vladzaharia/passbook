import type { ServiceContext } from '../../platform/service-context.ts';
import { getConnection, patchConnection } from './repo.ts';
import { getTokenState } from './repo-oauth.ts';
import { setReconnectMark } from './repo-oauth-refresh.ts';

/** `connections.last_error_code` while the vendor has refused the stored refresh token: only a new sign-in clears it. */
export const OAUTH_RECONNECT = 'OAUTH_RECONNECT';

/** The mark lives on `connection_oauth`, so a finished sync cannot overwrite it. */
export async function needsReconnect(
  ctx: ServiceContext,
  conn: { id: string; orgId: string },
): Promise<boolean> {
  return (await getTokenState(ctx.env.DB, conn.orgId, conn.id))?.reconnectAt != null;
}

/** The vendor refused the refresh: stop refreshing and syncing until the person signs in again. */
export async function markReconnect(
  ctx: ServiceContext,
  conn: { id: string; orgId: string },
): Promise<void> {
  const now = ctx.clock.now();
  await setReconnectMark(ctx.env.DB, { connectionId: conn.id, orgId: conn.orgId, now });
  await patchConnection(
    ctx,
    conn.id,
    {
      health: 'failing',
      lastErrorCode: OAUTH_RECONNECT,
      lastErrorAt: now,
      nextRunAt: null,
      updatedAt: now,
    },
    { actor: { orgId: conn.orgId } },
  );
  ctx.log.warn('connection.oauth.reconnect_required', {
    orgId: conn.orgId,
    connectionId: conn.id,
    code: OAUTH_RECONNECT,
  });
}

/** A fresh sign-in replaces the refused token; storing it already cleared the mark column. */
export async function clearReconnect(
  ctx: ServiceContext,
  conn: { id: string; orgId: string },
): Promise<void> {
  if ((await getConnection(ctx.env.DB, conn.id))?.lastErrorCode !== OAUTH_RECONNECT) return;
  const now = ctx.clock.now();
  await patchConnection(
    ctx,
    conn.id,
    {
      health: 'unknown',
      consecutiveFailures: 0,
      lastErrorCode: null,
      lastErrorAt: null,
      updatedAt: now,
    },
    { actor: { orgId: conn.orgId } },
  );
}
