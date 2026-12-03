import type { OAuthOutcome } from '../../../shared/contracts/connections-oauth.ts';
import { type ConnectorDefinition, ConnectorError } from '../../connectors/types.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  type KekRing,
  loadKekRing,
} from '../../platform/crypto.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { randomBytes, sha256, sha256Hex, toBase64Url } from '../../platform/ids.ts';
import { assertSafeUrl, platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeConnection } from './access.ts';
import { clearReconnect } from './oauth-reconnect.ts';
import { exchangeCode, oauthHostAllowed, redirectUri } from './oauth-token-call.ts';
import { oauthClient, sealTokens } from './oauth-tokens.ts';
import { type ConnectionRow, getConnection } from './repo.ts';
import { consumeFlow, insertFlow, lapsedFlow, storeConnectedTokens } from './repo-oauth.ts';

/** A flow lives ten minutes. */
export const OAUTH_FLOW_TTL_MS = 10 * 60_000;

const verifierAad = (stateHash: string, orgId: string) =>
  credentialAad(stateHash, orgId, 'oauth-verifier');

async function challengeOf(verifier: string): Promise<string> {
  return toBase64Url(await sha256(verifier));
}

export interface OAuthCaller {
  userId: string;
  sessionId: string;
}

/** The vendor URL to send the person to. The state is shown once here and stored only as a hash. */
export async function startOAuth(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  conn: ConnectionRow,
  caller: OAuthCaller,
): Promise<string> {
  const oauth = def.oauth;
  if (!oauth) throw new ValidationError('This connector does not use OAuth.');
  const client = oauthClient(ctx.env, def.type);
  if (!client) throw new ValidationError('OAuth is not set up for this connector.');
  const platformHosts = platformHostsOf(ctx.env);
  const authorizeUrl = oauth.authorizeUrl(conn.config);
  const tokenUrl = oauth.tokenUrl(conn.config);
  const revokeUrl = oauth.revokeUrl?.(conn.config) ?? null;
  for (const url of [authorizeUrl, tokenUrl, ...(revokeUrl ? [revokeUrl] : [])]) {
    if (!oauthHostAllowed(def, url))
      throw new ValidationError(
        'This connection points OAuth at a host the connector does not allow.',
        [],
        'OAUTH_HOST_REFUSED',
      );
  }
  const authorize = assertSafeUrl(authorizeUrl, platformHosts);
  const state = toBase64Url(randomBytes(32));
  const stateHash = await sha256Hex(state);
  const now = ctx.clock.now();
  const usePkce = oauth.pkce !== false;
  const verifier = usePkce ? toBase64Url(randomBytes(48)) : null;
  const ring = await loadKekRing(ctx.env);
  await insertFlow(ctx.env.DB, {
    stateHash,
    orgId: conn.orgId,
    userId: caller.userId,
    sessionId: caller.sessionId,
    connectionId: conn.id,
    connectorType: def.type,
    tokenUrl,
    revokeUrl,
    verifier: verifier
      ? await encryptSecret(ring, verifier, verifierAad(stateHash, conn.orgId))
      : null,
    now,
    expiresAt: now + OAUTH_FLOW_TTL_MS,
  });
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('client_id', client.id);
  authorize.searchParams.set('redirect_uri', redirectUri(ctx, def.type));
  authorize.searchParams.set('scope', oauth.scopes(conn.config).join(' '));
  authorize.searchParams.set('state', state);
  if (verifier) {
    authorize.searchParams.set('code_challenge', await challengeOf(verifier));
    authorize.searchParams.set('code_challenge_method', 'S256');
  }
  return authorize.toString();
}

const refused = () => new NotFoundError('Not found.', 'NOT_FOUND');

/** `refused`: the person declined at the vendor. `expired`: the state or the code outlived its window. */
export type CallbackResult = { connectionId: string; outcome: OAuthOutcome };

/**
 * Completes a flow. Every refusal (unknown, replayed, expired, another user, session, org or connector
 * type) is the same 404 with no detail, so a probe learns nothing.
 */
export async function finishOAuth(
  ctx: ServiceContext,
  def: ConnectorDefinition,
  auth: SessionAuth,
  query: { state: string; code?: string | undefined; error?: string | undefined },
): Promise<CallbackResult> {
  const now = ctx.clock.now();
  const stateHash = await sha256Hex(query.state);
  const flow = await consumeFlow(ctx.env.DB, {
    stateHash,
    userId: auth.userId,
    sessionId: auth.sessionId,
    connectorType: def.type,
    now,
  });
  if (!def.oauth) throw refused();
  if (!flow) {
    // Only the flow's own user and session learn that it ran out; any other mismatch stays a 404.
    const lapsed = await lapsedFlow(ctx.env.DB, {
      stateHash,
      userId: auth.userId,
      sessionId: auth.sessionId,
      connectorType: def.type,
      now,
    });
    if (!lapsed) throw refused();
    return { connectionId: lapsed.connectionId, outcome: 'expired' };
  }
  // The person must still be allowed to manage connections, not just belong to the org.
  try {
    await authorizeConnection(ctx, auth, flow.orgId, 'integrations:manage');
  } catch {
    throw refused();
  }
  if (query.error || !query.code) {
    return {
      connectionId: flow.connectionId,
      outcome: query.error === 'access_denied' ? 'refused' : 'failed',
    };
  }
  const ring: KekRing = await loadKekRing(ctx.env);
  const verifier = flow.verifier
    ? await decryptSecretText(ring, flow.verifier, verifierAad(stateHash, flow.orgId))
    : null;
  const conn = await getConnection(ctx.env.DB, flow.connectionId);
  if (!conn || conn.orgId !== flow.orgId) throw refused();
  let tokens: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    tokens = await exchangeCode(
      ctx,
      def,
      oauthClient(ctx.env, def.type),
      flow.tokenUrl,
      query.code,
      verifier,
    );
  } catch (error) {
    if (!(error instanceof ConnectorError)) throw error;
    ctx.log.warn('connection.oauth.exchange_failed', {
      orgId: flow.orgId,
      connectionId: flow.connectionId,
      code: 'OAUTH_EXCHANGE_FAILED',
    });
    // `invalid_grant` is a code that was spent or has lapsed; any other refusal is not the person's to fix.
    return {
      connectionId: flow.connectionId,
      outcome: error.code === 'AUTH' ? 'expired' : 'failed',
    };
  }
  await storeConnectedTokens(ctx.env.DB, {
    connectionId: flow.connectionId,
    orgId: flow.orgId,
    envelope: await sealTokens(ring, flow.connectionId, flow.orgId, tokens),
    tokenUrl: flow.tokenUrl,
    revokeUrl: flow.revokeUrl,
    userId: auth.userId,
    now: ctx.clock.now(),
  });
  await clearReconnect(ctx, { id: flow.connectionId, orgId: flow.orgId });
  ctx.log.info('connection.oauth.connected', {
    orgId: flow.orgId,
    connectionId: flow.connectionId,
  });
  return { connectionId: flow.connectionId, outcome: 'connected' };
}
