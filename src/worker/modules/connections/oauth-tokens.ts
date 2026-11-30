import type { ConnectorDefinition, OAuthTokenEnvelope } from '../../connectors/types.ts';
import { ConnectorError } from '../../connectors/types.ts';
import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  type KekRing,
  loadKekRing,
} from '../../platform/crypto.ts';
import type { AppEnv } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getDeps } from './deps.ts';
import { markReconnect } from './oauth-reconnect.ts';
import {
  CALL_TIMEOUT_MS,
  egress,
  type OAuthClient,
  oauthHostAllowed,
  tokenCall,
} from './oauth-token-call.ts';
import type { ConnectionRow } from './repo.ts';
import { getCredential } from './repo-credentials.ts';
import {
  claimLease,
  deleteTokens,
  getTokenState,
  releaseLease,
  rotateTokens,
} from './repo-oauth.ts';

const LEASE_MS = 30_000;
const REFRESH_SKEW_MS = 60_000;
const HISTORY_KEEP_MS = 7 * 24 * 3_600_000;
const WAIT_STEP_MS = 400;
const WAIT_STEPS = 6;

/** Worker secrets `OAUTH_<TYPE>_CLIENT_ID` and `_CLIENT_SECRET`; the type is upper-cased, other characters become `_`. */
export function oauthClient(env: AppEnv, type: string): OAuthClient | null {
  const name = type.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const vars = env as unknown as Record<string, unknown>;
  const id = vars[`OAUTH_${name}_CLIENT_ID`];
  const secret = vars[`OAUTH_${name}_CLIENT_SECRET`];
  return typeof id === 'string' && id && typeof secret === 'string' && secret
    ? { id, secret }
    : null;
}

/** Tokens are sealed under the connection id, so a row moved to another connection or org cannot open. */
const tokenAad = (connectionId: string, orgId: string) =>
  credentialAad(connectionId, orgId, 'connector');

export async function sealTokens(
  ring: KekRing,
  connectionId: string,
  orgId: string,
  tokens: OAuthTokenEnvelope,
): Promise<Envelope> {
  return encryptSecret(ring, JSON.stringify(tokens), tokenAad(connectionId, orgId));
}

function isEnvelope(v: unknown): v is OAuthTokenEnvelope {
  const o = v as Partial<OAuthTokenEnvelope> | null;
  return !!o && o.type === 'oauth' && typeof o.access === 'string';
}

async function openTokens(
  ctx: ServiceContext,
  conn: Pick<ConnectionRow, 'id' | 'orgId'>,
): Promise<OAuthTokenEnvelope | null> {
  const row = await getCredential(ctx.env.DB, conn.orgId, conn.id);
  if (!row) return null;
  const ring = await loadKekRing(ctx.env);
  const parsed: unknown = JSON.parse(
    await decryptSecretText(ring, row.envelope, tokenAad(conn.id, conn.orgId)),
  );
  if (!isEnvelope(parsed)) throw new ConnectorError('AUTH', { permanent: true });
  return parsed;
}

export interface AccessOptions {
  /** The token the vendor just answered 401 to: it is replaced even before its expiry, unless another caller already did. */
  rejected?: string;
  /** Refresh when the token expires within this (never more than half its lifetime); the minute hook looks ahead, a sync does not. */
  skewMs?: number;
}

/** A token the vendor rejected is replaced once; a token minted within this is not replaced again. */
const REJECT_REFRESH_GAP_MS = 60_000;

/** Fresh enough: not the rejected token, and not inside the look-ahead, which is capped at half the token's lifetime. */
function usable(t: OAuthTokenEnvelope, now: number, o: AccessOptions, issuedAt: number): boolean {
  if (t.access === o.rejected) return false;
  if (t.expiresAt === null) return true;
  const skew = Math.min(o.skewMs ?? REFRESH_SKEW_MS, Math.max(0, (t.expiresAt - issuedAt) / 2));
  return t.expiresAt - skew > now;
}

const issuedAtOf = (s: { refreshedAt: number | null; connectedAt: number }) =>
  s.refreshedAt ?? s.connectedAt;

/**
 * A usable access token. Near expiry (or after a 401) one caller takes the lease and refreshes; the others wait
 * for the new version instead of spending the refresh token a second time (vendors that rotate it would reject the loser).
 * The hook and a sync's 401 retry both come through here.
 */
export async function accessToken(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
  opts: AccessOptions = {},
): Promise<string> {
  for (let step = 0; step <= WAIT_STEPS; step++) {
    const tokens = await openTokens(ctx, conn);
    const state = await getTokenState(ctx.env.DB, conn.orgId, conn.id);
    if (!tokens || !state) throw new ConnectorError('AUTH', { permanent: true });
    const now = ctx.clock.now();
    if (usable(tokens, now, opts, issuedAtOf(state))) return tokens.access;
    if (!tokens.refresh || state.reconnectAt !== null)
      throw new ConnectorError('AUTH', { permanent: true });
    // A vendor that rejects every new token would otherwise be refreshed on every request.
    if (
      opts.rejected === tokens.access &&
      state.refreshedAt !== null &&
      now - state.refreshedAt < REJECT_REFRESH_GAP_MS
    )
      throw new ConnectorError('AUTH', { permanent: true, httpStatus: 401 });
    const owner = ctx.ids.id();
    if (
      await claimLease(ctx.env.DB, {
        connectionId: conn.id,
        orgId: conn.orgId,
        owner,
        now,
        until: now + LEASE_MS,
      })
    ) {
      return refreshHeld(ctx, def, conn, owner, opts);
    }
    await getDeps().sleep(WAIT_STEP_MS);
  }
  throw new ConnectorError('UPSTREAM', { retryAfterMs: 2_000 });
}

async function refreshHeld(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
  owner: string,
  opts: AccessOptions,
): Promise<string> {
  try {
    // Re-read under the lease: the holder before us may have just rotated.
    const state = await getTokenState(ctx.env.DB, conn.orgId, conn.id);
    const tokens = await openTokens(ctx, conn);
    if (!state || !tokens?.refresh) throw new ConnectorError('AUTH', { permanent: true });
    if (usable(tokens, ctx.clock.now(), opts, issuedAtOf(state))) {
      await releaseLease(ctx.env.DB, { connectionId: conn.id, orgId: conn.orgId, owner });
      return tokens.access;
    }
    const next = await tokenCall(
      ctx,
      def,
      oauthClient(ctx.env, def.type),
      state.tokenUrl,
      { grant_type: 'refresh_token', refresh_token: tokens.refresh },
      tokens.refresh,
    );
    const now = ctx.clock.now();
    const ring = await loadKekRing(ctx.env);
    const ok = await rotateTokens(ctx.env.DB, {
      connectionId: conn.id,
      orgId: conn.orgId,
      owner,
      version: state.version,
      envelope: await sealTokens(ring, conn.id, conn.orgId, next),
      historyId: ctx.ids.id(),
      now,
      keepUntil: now + HISTORY_KEEP_MS,
    });
    if (!ok) throw new ConnectorError('UPSTREAM', { retryAfterMs: 2_000 });
    return next.access;
  } catch (error) {
    await releaseLease(ctx.env.DB, { connectionId: conn.id, orgId: conn.orgId, owner });
    // The vendor said invalid_grant: retrying cannot help, a new sign-in can. Other refusals are platform setup, not the person's.
    if (
      error instanceof ConnectorError &&
      error.code === 'AUTH' &&
      error.httpStatus !== undefined
    ) {
      ctx.log.warn('connection.oauth.refresh_refused', {
        connectionId: conn.id,
        code: 'OAUTH_REFRESH_REFUSED',
      });
      await markReconnect(ctx, conn);
    }
    throw error;
  }
}

async function holdLease(
  ctx: ServiceContext,
  conn: Pick<ConnectionRow, 'id' | 'orgId'>,
  owner: string,
): Promise<boolean> {
  // A refresh in flight holds the lease for at most one vendor call.
  const deadline = ctx.clock.now() + CALL_TIMEOUT_MS;
  for (let step = 0; step <= CALL_TIMEOUT_MS / WAIT_STEP_MS; step++) {
    const now = ctx.clock.now();
    if (
      await claimLease(ctx.env.DB, {
        connectionId: conn.id,
        orgId: conn.orgId,
        owner,
        now,
        until: now + LEASE_MS,
      })
    )
      return true;
    if (now >= deadline) break;
    await getDeps().sleep(WAIT_STEP_MS);
  }
  return false;
}

/** Disconnect: best-effort revoke at the vendor (the URL pinned at connect), then the tokens are deleted whatever it answers. */
export async function revokeOAuth(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
): Promise<void> {
  const client = oauthClient(ctx.env, def.type);
  // The vendor's webhooks go while the tokens still open; a failure here never keeps the tokens.
  try {
    await getDeps().unregisterHooks(ctx, def, conn);
  } catch {
    ctx.log.warn('connection.oauth.unregister_failed', {
      connectionId: conn.id,
      code: 'OAUTH_UNREGISTER_FAILED',
    });
  }
  const owner = ctx.ids.id();
  try {
    // The same lease as a refresh: one that is in flight finishes first, so it cannot mint a refresh token nobody revokes.
    // Without the lease the current refresh token is revoked anyway; the row is then gone, so the in-flight rotation fails closed.
    await holdLease(ctx, conn, owner);
    const state = await getTokenState(ctx.env.DB, conn.orgId, conn.id);
    const revokeUrl = state?.revokeUrl;
    if (revokeUrl && client && oauthHostAllowed(def, revokeUrl)) {
      const tokens = await openTokens(ctx, conn);
      if (tokens) {
        await egress(ctx, def)(revokeUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: tokens.refresh ?? tokens.access,
            client_id: client.id,
            client_secret: client.secret,
          }),
        });
      }
    }
  } catch {
    ctx.log.warn('connection.oauth.revoke_failed', {
      connectionId: conn.id,
      code: 'OAUTH_REVOKE_FAILED',
    });
  } finally {
    await deleteTokens(ctx.env.DB, { connectionId: conn.id, orgId: conn.orgId });
  }
}
