import { connectors } from '../../connectors/registry.ts';
import { ConnectorError } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { accessToken } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { oauthSlice } from './repo-oauth-refresh.ts';

/** Tokens that expire within this (or half their lifetime, if shorter) are refreshed ahead of the sync that would otherwise do it. */
export const REFRESH_AHEAD_MS = 10 * 60_000;

/** No new refresh starts after this much of the tick; the rest of the slice comes round again. */
export const TICK_BUDGET_MS = 25_000;

/** Minute hook `connections.oauth_refresh`. It takes the same lease as a sync's refresh, so the two never both spend the token. */
export async function refreshOAuthTokens(ctx: ServiceContext): Promise<void> {
  const started = ctx.clock.now();
  const tick = Math.floor(started / 60_000);
  const misconfigured = new Set<string>();
  for (const { id } of await oauthSlice(ctx.env.DB, tick, started)) {
    if (ctx.clock.now() - started >= TICK_BUDGET_MS) break;
    const conn = await getConnection(ctx.env.DB, id);
    const def = conn ? connectors.get(conn.connectorType) : undefined;
    if (!conn || !def?.oauth || misconfigured.has(def.type)) continue;
    try {
      await accessToken(ctx, def, conn, { skewMs: REFRESH_AHEAD_MS });
    } catch (error) {
      if (error instanceof ConnectorError && error.code === 'CONFIG') {
        // The platform's client is refused, the same for every connection of the type: once per tick, nobody marked.
        misconfigured.add(def.type);
        ctx.log.error('connection.oauth.client_rejected', {
          connectorType: def.type,
          code: 'OAUTH_CLIENT_REJECTED',
        });
      } else if (!(error instanceof ConnectorError && error.permanent))
        // A refused refresh token is already marked for reconnect; anything else is tried again when the slice returns.
        ctx.log.warn('connection.oauth.refresh_failed', {
          connectionId: id,
          code: 'OAUTH_REFRESH_FAILED',
        });
    }
  }
}
