import { connectors } from '../../connectors/registry.ts';
import { ConnectorError } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { OAUTH_RECONNECT } from './oauth-reconnect.ts';
import { accessToken } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { oauthSlice } from './repo-oauth-refresh.ts';

/** Tokens that expire within this are refreshed ahead of the sync that would otherwise do it. */
export const REFRESH_AHEAD_MS = 10 * 60_000;

/** Minute hook `connections.oauth_refresh`. It takes the same lease as a sync's refresh, so the two never both spend the token. */
export async function refreshOAuthTokens(ctx: ServiceContext): Promise<void> {
  const tick = Math.floor(ctx.clock.now() / 60_000);
  for (const { id } of await oauthSlice(ctx.env.DB, tick, OAUTH_RECONNECT)) {
    const conn = await getConnection(ctx.env.DB, id);
    const def = conn ? connectors.get(conn.connectorType) : undefined;
    if (!conn || !def?.oauth) continue;
    try {
      await accessToken(ctx, def, conn, { skewMs: REFRESH_AHEAD_MS });
    } catch (error) {
      // A permanent refusal is already marked for reconnect; anything else is tried again when the slice returns.
      if (!(error instanceof ConnectorError && error.permanent))
        ctx.log.warn('connection.oauth.refresh_failed', {
          connectionId: id,
          code: 'OAUTH_REFRESH_FAILED',
        });
    }
  }
}
