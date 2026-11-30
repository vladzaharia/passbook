import type { Json } from '../../../shared/contracts/common.ts';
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
import { type AppEnv, baseUrl } from '../../platform/env.ts';
import { createSafeFetch, platformHostsOf, type SafeFetch } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getDeps } from './deps.ts';
import { markReconnect, needsReconnect } from './oauth-reconnect.ts';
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
/** Under the lease, so a slow vendor cannot outlive it and see a second caller spend the same refresh token. */
const CALL_TIMEOUT_MS = 20_000;
const REFRESH_SKEW_MS = 60_000;
const HISTORY_KEEP_MS = 7 * 24 * 3_600_000;
const WAIT_STEP_MS = 400;
const WAIT_STEPS = 6;

/** Worker secrets `OAUTH_<TYPE>_CLIENT_ID` and `_CLIENT_SECRET`; the type is upper-cased, other characters become `_`. */
export function oauthClient(env: AppEnv, type: string): { id: string; secret: string } | null {
  const name = type.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const vars = env as unknown as Record<string, unknown>;
  const id = vars[`OAUTH_${name}_CLIENT_ID`];
  const secret = vars[`OAUTH_${name}_CLIENT_SECRET`];
  return typeof id === 'string' && id && typeof secret === 'string' && secret
    ? { id, secret }
    : null;
}

/** The one redirect URI a vendor is told about; it is built here, never read from a request. */
export function redirectUri(ctx: ServiceContext, type: string): string {
  return `${baseUrl(ctx.env)}/hooks/oauth/${encodeURIComponent(type)}/callback`;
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

function egress(ctx: ServiceContext, def: ConnectorDefinition): SafeFetch {
  const deps = getDeps();
  return createSafeFetch({
    platformHosts: platformHostsOf(ctx.env),
    timeoutMs: Math.min(def.defaults.timeoutMs, CALL_TIMEOUT_MS),
    ...(deps.resolver ? { resolver: deps.resolver } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

/** The platform client secret goes only to a host the connector declared; anything else is refused unsent. */
export function oauthHostAllowed(def: ConnectorDefinition, url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      (def.oauth?.hosts ?? []).some((h) => h.toLowerCase() === u.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function standardToken(
  body: Json,
  now: number,
  previousRefresh: string | null,
): OAuthTokenEnvelope {
  const o = (body ?? {}) as Record<string, Json>;
  if (typeof o.access_token !== 'string' || !o.access_token)
    throw new ConnectorError('AUTH', { permanent: true });
  const refresh =
    typeof o.refresh_token === 'string' && o.refresh_token ? o.refresh_token : previousRefresh;
  const expiresIn = typeof o.expires_in === 'number' && o.expires_in > 0 ? o.expires_in : null;
  return {
    type: 'oauth',
    access: o.access_token,
    refresh,
    expiresAt: expiresIn === null ? null : now + expiresIn * 1000,
  };
}

/** One form POST to the vendor's token endpoint through safe-fetch. The body and the secrets are never logged. */
async function tokenCall(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  tokenUrl: string,
  form: Record<string, string>,
  previousRefresh: string | null,
): Promise<OAuthTokenEnvelope> {
  const oauth = def.oauth;
  const client = oauthClient(ctx.env, def.type);
  if (!oauth || !client || !oauthHostAllowed(def, tokenUrl))
    throw new ConnectorError('CONFIG', { permanent: true });
  const res = await egress(ctx, def)(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ ...form, client_id: client.id, client_secret: client.secret }),
  });
  if (res.status >= 500 || res.status === 429)
    throw new ConnectorError('UPSTREAM', { httpStatus: res.status });
  if (res.status < 200 || res.status >= 300)
    throw new ConnectorError('AUTH', { permanent: true, httpStatus: res.status });
  let body: Json;
  try {
    body = res.json<Json>();
  } catch {
    throw new ConnectorError('UPSTREAM');
  }
  const now = ctx.clock.now();
  return oauth.parseToken ? oauth.parseToken(body, now) : standardToken(body, now, previousRefresh);
}

export function exchangeCode(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  tokenUrl: string,
  code: string,
  verifier: string | null,
): Promise<OAuthTokenEnvelope> {
  return tokenCall(
    ctx,
    def,
    tokenUrl,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(ctx, def.type),
      ...(verifier ? { code_verifier: verifier } : {}),
    },
    null,
  );
}

export interface AccessOptions {
  /** The token the vendor just answered 401 to: it is replaced even before its expiry, unless another caller already did. */
  rejected?: string;
  /** Refresh when the token expires within this; the minute hook looks ahead, a sync does not. */
  skewMs?: number;
}

const usable = (t: OAuthTokenEnvelope, now: number, o: AccessOptions) =>
  t.access !== o.rejected &&
  (t.expiresAt === null || t.expiresAt - (o.skewMs ?? REFRESH_SKEW_MS) > now);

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
    if (!tokens) throw new ConnectorError('AUTH', { permanent: true });
    if (usable(tokens, ctx.clock.now(), opts)) return tokens.access;
    if (!tokens.refresh || (await needsReconnect(ctx, conn)))
      throw new ConnectorError('AUTH', { permanent: true });
    const state = await getTokenState(ctx.env.DB, conn.orgId, conn.id);
    if (!state) throw new ConnectorError('AUTH', { permanent: true });
    const owner = ctx.ids.id();
    const now = ctx.clock.now();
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
    if (usable(tokens, ctx.clock.now(), opts)) {
      await releaseLease(ctx.env.DB, { connectionId: conn.id, orgId: conn.orgId, owner });
      return tokens.access;
    }
    const next = await tokenCall(
      ctx,
      def,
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
    if (error instanceof ConnectorError && error.permanent) {
      ctx.log.warn('connection.oauth.refresh_refused', {
        connectionId: conn.id,
        code: 'OAUTH_REFRESH_REFUSED',
      });
      // The vendor refused the refresh token (invalid_grant): retrying cannot help, a new sign-in can.
      if (error.code === 'AUTH') await markReconnect(ctx, conn);
    }
    throw error;
  }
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
  try {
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
