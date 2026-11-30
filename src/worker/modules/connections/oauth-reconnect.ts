import type { ServiceContext } from '../../platform/service-context.ts';
import { getConnection, patchConnection } from './repo.ts';

/** `connections.last_error_code` while the vendor has refused the stored refresh token: only a new sign-in clears it. */
export const OAUTH_RECONNECT = 'OAUTH_RECONNECT';

export async function needsReconnect(ctx: ServiceContext, conn: { id: string }): Promise<boolean> {
  return (await getConnection(ctx.env.DB, conn.id))?.lastErrorCode === OAUTH_RECONNECT;
}

/** The vendor refused the refresh: stop refreshing and syncing until the person signs in again. */
export async function markReconnect(
  ctx: ServiceContext,
  conn: { id: string; orgId: string },
): Promise<void> {
  const now = ctx.clock.now();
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

/** A fresh sign-in replaces the refused token. */
export async function clearReconnect(
  ctx: ServiceContext,
  conn: { id: string; orgId: string },
): Promise<void> {
  if (!(await needsReconnect(ctx, conn))) return;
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
