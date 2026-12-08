import type { Context } from 'hono';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { clientIp, clientRatePrefix, enforceRateLimit } from '../../platform/rate-limit.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { clearCookie, ipPrefix, readCookie, setSessionCookie } from '../auth/cookies.ts';
import { landingFor } from '../auth/landing.ts';
import {
  OidcGrantRefusedError,
  OidcNetworkError,
  OidcVerifyError,
  redeemAuthorizationCode,
} from '../auth/oidc-client.ts';
import { previewResponse } from '../auth/oidc-replay.ts';
import { hashSessionCookie, revokeOne } from '../auth/sessions.ts';
import { createOrgSsoSession } from '../auth/sessions-org-sso.ts';
import { ORG_SSO_COOKIE, orgRelyingParty, orgSsoRedirectUri } from './flows.ts';
import { linkPerson, verifyClaims } from './link.ts';
import { orgSsoPage } from './pages.ts';
import {
  consumeFlow,
  type FlowRow,
  getSealedSecret,
  markTested,
  touchIdentity,
} from './repo-flows.ts';

const REFUSALS = new Set([
  'ORG_SSO_NOT_MEMBER',
  'ORG_SSO_IDENTITY_CONFLICT',
  'ORG_SSO_ADMIN_REFUSED',
  'ORG_SSO_EMAIL_UNVERIFIED',
  'ORG_SSO_DOMAIN_NOT_CURRENT',
]);

/** The client secret, opened for the token request only. */
async function openSecret(ctx: ServiceContext, orgId: string): Promise<string | null> {
  const sealed = await getSealedSecret(ctx.env.DB, orgId);
  if (!sealed) return null;
  return decryptSecretText(
    await loadKekRing(ctx.env),
    sealed.envelope,
    credentialAad(sealed.configId, orgId, 'org_sso_client'),
  );
}

export async function callbackOrgSso(c: Context<AppBindings>) {
  const preview = previewResponse(c);
  if (preview) return preview;
  await enforceRateLimit(c.env, 'RL_LOGIN', `osso:${clientRatePrefix(c)}`);
  const ctx = serviceContext(c);
  const { code, state, iss, error } = c.req.query();
  const binding = readCookie(c, ORG_SSO_COOKIE);
  clearCookie(c, ORG_SSO_COOKIE);
  if (!state || !binding) return orgSsoPage(c, 'expired', 400, null);
  const flow = await consumeFlow(
    c.env.DB,
    await sha256Hex(state),
    await sha256Hex(binding),
    ctx.clock.now(),
  );
  if (!flow) return orgSsoPage(c, 'expired', 400, null);
  const next = flow.redirect_path;
  if (error || !code) return orgSsoPage(c, 'cancelled', 400, next);

  let claims: Record<string, unknown>;
  try {
    const rp = orgRelyingParty(c.env, {
      issuer: flow.issuer,
      clientId: flow.client_id,
      clientSecret: await openSecret(ctx, flow.org_id),
    });
    ({ claims } = await redeemAuthorizationCode(
      rp,
      {
        code,
        iss: iss ?? null,
        redirectUri: orgSsoRedirectUri(c.env),
        codeVerifier: flow.code_verifier,
        nonce: flow.nonce,
      },
      { nowMs: ctx.clock.now(), log: ctx.log },
    ));
  } catch (cause) {
    if (cause instanceof OidcNetworkError) {
      ctx.log.error('org_sso.network', { code: 'ORG_SSO_NETWORK', error: cause });
      return orgSsoPage(c, 'provider', 502, next);
    }
    if (cause instanceof OidcVerifyError || cause instanceof OidcGrantRefusedError) {
      ctx.log.warn('org_sso.rejected', { code: 'ORG_SSO_REJECTED', error: cause });
      return orgSsoPage(c, 'unverified', 400, next);
    }
    throw cause;
  }

  try {
    return await finish(c, ctx, flow, claims);
  } catch (cause) {
    if (!(cause instanceof AppError)) throw cause;
    if (cause.code === 'ORG_SSO_UNAVAILABLE') return orgSsoPage(c, 'unavailable', 403, next);
    if (!REFUSALS.has(cause.code)) throw cause;
    ctx.log.info('org_sso.refused', { orgId: flow.org_id, code: cause.code });
    return orgSsoPage(
      c,
      cause.code as Parameters<typeof orgSsoPage>[1],
      cause.status as 403 | 409,
      next,
    );
  }
}

async function finish(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  flow: FlowRow,
  claims: Record<string, unknown>,
) {
  const v = await verifyClaims(ctx, flow, claims);
  if (flow.purpose === 'test') {
    const now = ctx.clock.now();
    const by = flow.user_id ?? 'api_key';
    const done = await markTested(
      ctx,
      { orgId: flow.org_id, version: flow.config_version, by, now },
      {
        orgId: flow.org_id,
        actorType: flow.user_id ? 'user' : 'api_key',
        actorId: flow.user_id,
        action: 'org_sso.tested',
        targetType: 'org_sso_config',
        targetId: flow.org_id,
        detail: { domain: v.domain },
        ipPrefix: null,
      },
    );
    return done ? orgSsoPage(c, 'tested', 200, null) : orgSsoPage(c, 'unavailable', 403, null);
  }
  const { userId } = await linkPerson(ctx, flow, v);
  const now = ctx.clock.now();
  await touchIdentity(ctx.env.DB, flow.org_id, flow.issuer, v.subject, now);
  const held = readCookie(c, SESSION_COOKIE);
  if (held) await revokeOne(ctx, await hashSessionCookie(held));
  const session = await createOrgSsoSession(ctx, {
    userId,
    orgId: flow.org_id,
    configVersion: flow.config_version,
    issuer: flow.issuer,
    subject: v.subject,
    domain: v.domain,
    ...(typeof claims.auth_time === 'number' ? { authTime: claims.auth_time * 1000 } : {}),
    ipPrefix: ipPrefix(clientIp(c)),
    userAgent: c.req.header('user-agent') ?? null,
  });
  setSessionCookie(c, session.cookieValue, session.maxAgeSeconds);
  return c.redirect(await landingFor(ctx, userId, ['user'], flow.redirect_path, false), 302);
}
