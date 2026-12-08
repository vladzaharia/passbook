import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { insertOrgSsoSession } from './repo-org-sso-session.ts';
import { hashSessionCookie, lifetimeFor, type NewSession } from './sessions.ts';

export interface OrgSsoSessionInput {
  userId: string;
  orgId: string;
  /** The config version the flow started under. */
  configVersion: number;
  issuer: string;
  subject: string;
  /** The domain of the verified address that signed the person in. */
  domain: string;
  /** The IdP's `auth_time` (ms), when it sent one. */
  authTime?: number;
  ipPrefix: string | null;
  userAgent: string | null;
}

/**
 * The producer of org sign-on sessions: roles `["user"]`, scoped to the org, 1 h idle and 12 h absolute. The insert
 * itself re-checks that sign-on is still enabled at the flow's version and the person's domain still current, so
 * a suspension between the callback's reads and this write leaves no session (403 ORG_SSO_UNAVAILABLE).
 */
export async function createOrgSsoSession(
  ctx: ServiceContext,
  input: OrgSsoSessionInput,
): Promise<NewSession> {
  const now = ctx.clock.now();
  const life = lifetimeFor(['user'], 'org_sso');
  const cookieValue = ctx.ids.token(32);
  const idHash = await hashSessionCookie(cookieValue);
  const csrfSecret = ctx.ids.token(32);
  const claimed = input.authTime;
  const authTime =
    claimed !== undefined && Number.isFinite(claimed) && claimed > 0 && claimed <= now + 300_000
      ? Math.min(claimed, now)
      : null;
  const written = await insertOrgSsoSession(ctx.env.DB, {
    idHash,
    userId: input.userId,
    orgId: input.orgId,
    csrfSecret,
    authTime,
    now,
    idleExpiresAt: now + life.idleMs,
    expiresAt: now + life.absoluteMs,
    ipPrefix: input.ipPrefix,
    userAgent: input.userAgent?.slice(0, 256) ?? null,
    configVersion: input.configVersion,
    issuer: input.issuer,
    subject: input.subject,
    domain: input.domain,
    domainSince: now - ORG_SSO_DOMAIN_WINDOW_MS,
  });
  if (!written)
    throw new ForbiddenError('Org sign-on is not available right now.', 'ORG_SSO_UNAVAILABLE');
  return { cookieValue, idHash, csrfSecret, maxAgeSeconds: Math.floor(life.absoluteMs / 1000) };
}
