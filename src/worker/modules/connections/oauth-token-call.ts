import type { Json } from '../../../shared/contracts/common.ts';
import type { ConnectorDefinition, OAuthTokenEnvelope } from '../../connectors/types.ts';
import { ConnectorError } from '../../connectors/types.ts';
import { baseUrl } from '../../platform/env.ts';
import { createSafeFetch, platformHostsOf, type SafeFetch } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getDeps } from './deps.ts';

/** Under the refresh lease, so a slow vendor cannot outlive it and see a second caller spend the same refresh token. */
export const CALL_TIMEOUT_MS = 20_000;

export interface OAuthClient {
  id: string;
  secret: string;
}

/** The one redirect URI a vendor is told about; it is built here, never read from a request. */
export function redirectUri(ctx: ServiceContext, type: string): string {
  return `${baseUrl(ctx.env)}/hooks/oauth/${encodeURIComponent(type)}/callback`;
}

export function egress(ctx: ServiceContext, def: ConnectorDefinition): SafeFetch {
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

/**
 * Only `invalid_grant` says the person's grant is gone (AUTH, which marks the connection for a new sign-in).
 * Any other refusal (`invalid_client`, `unauthorized_client`, an unreadable body) is the platform's own setup (CONFIG).
 */
function refusal(res: { status: number; json<T>(): T }): ConnectorError {
  let error: unknown;
  try {
    error = (res.json<Json>() as { error?: unknown } | null)?.error;
  } catch {
    error = undefined;
  }
  return new ConnectorError(error === 'invalid_grant' ? 'AUTH' : 'CONFIG', {
    permanent: true,
    httpStatus: res.status,
  });
}

/** One form POST to the vendor's token endpoint through safe-fetch. The body and the secrets are never logged. */
export async function tokenCall(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  client: OAuthClient | null,
  tokenUrl: string,
  form: Record<string, string>,
  previousRefresh: string | null,
): Promise<OAuthTokenEnvelope> {
  const oauth = def.oauth;
  if (!oauth || !client || !oauthHostAllowed(def, tokenUrl))
    throw new ConnectorError('CONFIG', { permanent: true });
  const res = await egress(ctx, def)(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ ...form, client_id: client.id, client_secret: client.secret }),
  });
  if (res.status >= 500 || res.status === 429)
    throw new ConnectorError('UPSTREAM', { httpStatus: res.status });
  if (res.status < 200 || res.status >= 300) throw refusal(res);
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
  client: OAuthClient | null,
  tokenUrl: string,
  code: string,
  verifier: string | null,
): Promise<OAuthTokenEnvelope> {
  return tokenCall(
    ctx,
    def,
    client,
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
