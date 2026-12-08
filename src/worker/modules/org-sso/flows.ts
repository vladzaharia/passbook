import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { UpstreamError } from '../../platform/errors.ts';
import { clientRatePrefix, enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { baseUrl } from '../../platform/env.ts';
import { setBindingCookie } from '../auth/cookies.ts';
import { safeNext } from '../auth/next.ts';
import { OIDC_SCOPE } from '../auth/oidc-cimd.ts';
import {
  authorizationUrl,
  discover,
  issuerRelyingParty,
  newFlowSecrets,
  type RelyingParty,
} from '../auth/oidc-client.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import { orgSsoPage } from './pages.ts';
import { getConfig } from './repo.ts';
import { claimTestFlow, insertFlow, orgBySlug } from './repo-flows.ts';

export const ORG_SSO_COOKIE = '__Host-wallet_osso';
export const FLOW_TTL_MS = 10 * 60 * 1000;

export const orgSsoRedirectUri = (env: Parameters<typeof baseUrl>[0]) =>
  `${baseUrl(env)}/auth/org-sso/callback`;

/** The org's own relying party, built from the flow row (never from the current config): issuer host only. */
export function orgRelyingParty(
  env: AppBindings['Bindings'],
  cfg: { issuer: string; clientId: string; clientSecret?: string | null },
): RelyingParty {
  const host = new URL(env.PUBLIC_BASE_URL).hostname;
  return issuerRelyingParty({
    ...cfg,
    allowLoopbackHttp: host === 'localhost' || host === '127.0.0.1',
  });
}

async function toProvider(
  c: Context<AppBindings>,
  flow: { issuer: string; clientId: string; state: string; nonce: string; verifier: string },
) {
  const ctx = serviceContext(c);
  const rp = orgRelyingParty(c.env, { issuer: flow.issuer, clientId: flow.clientId });
  try {
    const discovered = await discover(rp, { nowMs: ctx.clock.now(), log: ctx.log });
    return c.redirect(
      authorizationUrl(discovered, rp, {
        redirectUri: orgSsoRedirectUri(c.env),
        scope: OIDC_SCOPE,
        state: flow.state,
        nonce: flow.nonce,
        codeChallenge: await sha256Base64Url(flow.verifier),
      }),
      302,
    );
  } catch (error) {
    ctx.log.error('org_sso.discovery_failed', { code: 'ORG_SSO_PROVIDER_UNREACHABLE', error });
    throw new UpstreamError(
      'The identity provider is unreachable.',
      'ORG_SSO_PROVIDER_UNREACHABLE',
    );
  }
}

/**
 * GET /auth/org-sso/{slug}/start. Without a ticket: a sign-in flow on the org's enabled config. With one (made by
 * POST /sso/test): the test flow it names, claimed once by this browser.
 */
export async function startOrgSso(c: Context<AppBindings>) {
  await enforceRateLimit(c.env, 'RL_LOGIN', `osso:${clientRatePrefix(c)}`);
  const ctx = serviceContext(c);
  const db = c.env.DB;
  const next = safeNext(c.req.query('next'));
  const org = await orgBySlug(db, c.req.param('slug') ?? '');
  const config = org ? await getConfig(db, org.id) : null;
  const binding = ctx.ids.token(32);
  const ticket = c.req.query('ticket');
  if (ticket) {
    const claimed = await claimTestFlow(
      db,
      await sha256Hex(ticket),
      await sha256Hex(binding),
      ctx.clock.now(),
    );
    if (!claimed || !config) return orgSsoPage(c, 'expired', 400, null);
    setBindingCookie(c, ORG_SSO_COOKIE, binding, FLOW_TTL_MS / 1000);
    return toProvider(c, {
      issuer: config.issuer,
      clientId: config.client_id,
      state: ticket,
      nonce: claimed.nonce,
      verifier: claimed.code_verifier,
    });
  }
  if (!org || !config || (config.state !== 'enabled' && config.state !== 'enforced'))
    return orgSsoPage(c, 'unavailable', 404, next);
  const secrets = await newFlowSecrets(false);
  await insertFlow(db, {
    stateHash: await sha256Hex(secrets.state),
    orgId: org.id,
    configVersion: config.version,
    issuer: config.issuer,
    clientId: config.client_id,
    nonce: secrets.nonce,
    verifier: secrets.verifier,
    redirectPath: next,
    bindingHash: await sha256Hex(binding),
    purpose: 'sign_in',
    userId: null,
    expiresAt: ctx.clock.now() + FLOW_TTL_MS,
  });
  setBindingCookie(c, ORG_SSO_COOKIE, binding, FLOW_TTL_MS / 1000);
  return toProvider(c, {
    issuer: config.issuer,
    clientId: config.client_id,
    state: secrets.state,
    nonce: secrets.nonce,
    verifier: secrets.verifier,
  });
}
