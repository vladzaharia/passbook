import type { Actor } from '../../platform/context.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { ConflictError, NotFoundError, RateLimitedError } from '../../platform/errors.ts';
import { checkRateLimit } from '../../platform/rate-limit.ts';
import { createSafeFetch, platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { WebhookAccess } from './access.ts';
import { openActiveSecrets } from './capture.ts';
import { SEND_TIMEOUT_MS } from './deliver.ts';
import { sendAllowed } from './deliver-gate.ts';
import { assertUnowned } from './owned.ts';
import { markVerified } from './repo-endpoints.ts';
import { resolverFor } from './resolver-memo.ts';
import { auditEndpoint, commitEndpoint, requireEndpoint, webhookGrant } from './service.ts';
import { hostOf } from './url.ts';
import { challengeEndpoint, type VerifyReason } from './verify.ts';

export interface VerifyOutcome {
  verified: boolean;
  reason: VerifyReason | null;
}

/**
 * Asks the receiver to prove it holds the secret, now. A pass stamps `verified_at` and lets held
 * deliveries go; a failure is an answer, not an error. Ten a minute per tenant, apart from test sends.
 */
export async function verify(
  ctx: ServiceContext,
  actor: Actor,
  access: WebhookAccess,
  endpointId: string,
): Promise<VerifyOutcome> {
  const endpoint = assertUnowned(await requireEndpoint(ctx, access, endpointId));
  if (endpoint.target === 'capture') return { verified: true, reason: null };
  const { orgId, mode } = access.authority;
  if (!(await checkRateLimit(ctx.env, 'RL_WEBHOOK_OUT', `verify:${orgId}:${mode}`)))
    throw new RateLimitedError();
  if (!(await sendAllowed(ctx, endpoint, false))) throw new RateLimitedError();
  const secrets = await openActiveSecrets(ctx, await loadKekRing(ctx.env), endpoint);
  const send = createSafeFetch({
    platformHosts: platformHostsOf(ctx.env),
    timeoutMs: SEND_TIMEOUT_MS,
    discardBody: true,
    resolver: resolverFor(ctx.env, () => ctx.clock.now()),
  });
  // No secret is the platform's fault, not the receiver's.
  if (secrets.length === 0)
    throw new ConflictError('The endpoint has no signing secret.', 'SECRET_UNAVAILABLE');
  const result = await challengeEndpoint(ctx, send, endpoint, secrets);
  const g = webhookGrant(ctx, access, 'endpoint.verify');
  if (result.ok) markVerified(g, endpointId, endpoint.url, ctx.clock.now());
  auditEndpoint(ctx, g, actor, access, 'webhook.endpoint.verify', endpointId, {
    host: hostOf(endpoint.url),
    ok: result.ok,
  });
  try {
    await commitEndpoint(g);
  } catch (error) {
    // The URL was changed while the old one was challenged: the new one has not answered.
    const moved = error instanceof ConflictError && error.code === 'LINEAGE_CHANGED';
    if (!moved && !(error instanceof NotFoundError)) throw error;
    await requireEndpoint(ctx, access, endpointId);
    return { verified: false, reason: 'URL_CHANGED' };
  }
  return { verified: result.ok, reason: result.ok ? null : result.reason };
}
