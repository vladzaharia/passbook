import { createMiddleware } from 'hono/factory';
import { mintScimCaller, type ScimCaller } from '../../jobs/scim-ingress.ts';
import type { AppBindings } from '../../platform/context.ts';
import { bump } from '../../platform/counters.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { RateLimitedError, UnauthenticatedError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { checkRateLimit, clientIp, clientRatePrefix } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { activeToken, touchToken } from './repo.ts';

const MAX_TOKEN = 512;
const MINUTE = 60_000;
/** Requests a minute from an org's directory. */
export const SCIM_REQUESTS_PER_MINUTE = 600;
const touched = new Map<string, number>();

const bearerOf = (header: string | undefined): string | null => {
  const m = /^Bearer ([^\s]+)$/i.exec(header ?? '');
  return m?.[1] && m[1].length <= MAX_TOKEN ? m[1] : null;
};

declare module 'hono' {
  interface ContextVariableMap {
    scimCaller: ScimCaller;
  }
}

/**
 * Bearer check of `/scim/orgs/{id}/v2`: the token of that org (compared by its SHA-256 hash in the query, so the
 * lookup leaks nothing), an active org, and the `members.sync` entitlement (403 FEATURE_NOT_INCLUDED without it).
 * A wrong token is charged to the Workers limiter by network prefix; a right one to the org's own minute budget.
 */
export const orgScimAuth = createMiddleware<AppBindings>(async (c, next) => {
  const orgId = c.req.param('id') ?? '';
  const now = c.var.clock.now();
  const token = bearerOf(c.req.header('authorization'));
  const row = token ? await activeToken(c.env.DB, orgId, await sha256Hex(token)) : null;
  const window = Math.floor(now / MINUTE) * MINUTE;
  const retry = Math.max(Math.ceil((window + MINUTE - now) / 1000), 1);
  if (!row) {
    if (!(await checkRateLimit(c.env, 'RL_PUBLIC', `scim-org-miss:${clientRatePrefix(c)}`)))
      throw new RateLimitedError(retry);
    c.var.log.warn('org_scim.auth_failed', {
      code: 'SCIM_AUTH_FAILED',
      ipPrefix: ipPrefix(clientIp(c)),
    });
    throw new UnauthenticatedError('Invalid token.', 'SCIM_AUTH_FAILED');
  }
  if ((await bump(c.env.DB, `org-scim:requests:${orgId}`, window)) > SCIM_REQUESTS_PER_MINUTE)
    throw new RateLimitedError(retry);
  await requireEntitled(serviceContext(c), orgId, 'members.sync');
  if (now - (touched.get(row.id) ?? 0) >= MINUTE) {
    touched.set(row.id, now);
    await touchToken(c.env.DB, row.id, now).catch(() => {
      c.var.log.warn('org_scim.touch_failed', { code: 'SCIM_TOUCH_FAILED' });
    });
  }
  c.set('scimCaller', mintScimCaller(row.org_id, row.id));
  await next();
});
