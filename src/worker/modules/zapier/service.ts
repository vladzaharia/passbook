import type { z } from 'zod';
import {
  LATEST_WEBHOOK_API_VERSION,
  type WebhookEventType,
} from '../../../shared/contracts/webhooks.ts';
import type { ZapierSubscribeSchema } from '../../../shared/contracts/webhooks-zapier.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import {
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from '../../platform/errors.ts';
import { checkRateLimit } from '../../platform/rate-limit.ts';
import { platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { fenceOf } from '../webhooks/access.ts';
import { noteActiveEndpoint } from '../webhooks/kick.ts';
import { buildEnvelope } from '../webhooks/payload.ts';
import { getEndpoint, insertEndpoint } from '../webhooks/repo-endpoints.ts';
import { insertSecret } from '../webhooks/repo-secrets.ts';
import { sampleRow } from '../webhooks/sample-events.ts';
import { newEndpointSecret, sealSecret } from '../webhooks/secrets.ts';
import { auditEndpoint, commitEndpoint, webhookGrant } from '../webhooks/service.ts';
import { checkTemplates } from '../webhooks/service-checks.ts';
import { hostOf, normalizeEndpointUrl } from '../webhooks/url.ts';
import type { ZapierAccess } from './access.ts';
import { ZAPIER_HOOK_HOSTS } from './hosts.ts';

type SubscribeInput = z.infer<typeof ZapierSubscribeSchema>;

/**
 * Subscribe and unsubscribe churn is bounded per connection (60 a minute), so a leaked key cannot spend KEK seals,
 * audit rows and queue kicks without end. It runs after authorization, on the key tier's 60-a-minute binding.
 */
async function withinHookBudget(ctx: ServiceContext, access: ZapierAccess): Promise<void> {
  if (!(await checkRateLimit(ctx.env, 'RL_API_KEY_T60', `zapier-hooks:${access.connectionId}`)))
    throw new RateLimitedError();
}

/** The static URL rules, then the allowlist: only a Zapier hook host receives an owned endpoint's events. */
function checkedHook(ctx: ServiceContext, raw: string): string {
  const url = normalizeEndpointUrl(raw, platformHostsOf(ctx.env));
  if (!ZAPIER_HOOK_HOSTS.includes(hostOf(url)))
    throw new ValidationError(
      'The hook URL must be a Zapier hook.',
      [{ path: 'hookUrl', message: 'Not a Zapier hook host', code: 'custom' }],
      'ZAPIER_HOOK_HOST',
    );
  return url;
}

/**
 * Zapier's subscribe: an endpoint the connection owns, signed with a secret nobody reads (the receiver is Zapier).
 * It takes no `webhooks.endpoints` slot and skips the org's endpoint-create rate limit; the connection's own 100 hooks
 * cap (migration 0450) and the `connectors` entitlement bound it. In Test the plan check is waived, as everywhere.
 */
export async function subscribe(ctx: ServiceContext, access: ZapierAccess, input: SubscribeInput) {
  const { orgId, mode } = access.authority;
  await withinHookBudget(ctx, access);
  const url = checkedHook(ctx, input.hookUrl);
  const templateIds = await checkTemplates(ctx, orgId, input.templateIds);
  const id = ctx.ids.id();
  const secretId = ctx.ids.id();
  const now = ctx.clock.now();
  const envelope = await sealSecret(await loadKekRing(ctx.env), newEndpointSecret(ctx), {
    secretId,
    orgId,
    endpointId: id,
    mode,
  });
  const g = webhookGrant(ctx, access, 'owned.create', [
    entitled('connectors', 'zapier', { testWaived: true }),
  ]);
  insertEndpoint(g, {
    id,
    url,
    description: `Zapier: ${input.event}`,
    eventTypes: [input.event],
    templateIds,
    apiVersion: LATEST_WEBHOOK_API_VERSION,
    ownerConnectionId: access.connectionId,
    createdBy: null,
    now,
  });
  insertSecret(g, { id: secretId, endpointId: id, envelope, now });
  auditEndpoint(
    ctx,
    g,
    { type: 'api_key', id: access.keyId },
    access,
    'webhook.endpoint.create',
    id,
    {
      host: hostOf(url),
      owner: access.connectionId,
      eventTypes: [input.event],
    },
  );
  try {
    await commitEndpoint(g);
  } catch (error) {
    if (error instanceof Error && /owned endpoint limit/.test(error.message))
      throw new ConflictError('This connection already has 100 hooks.', 'ZAPIER_HOOK_LIMIT');
    throw error;
  }
  noteActiveEndpoint(ctx);
  ctx.log.info('zapier.hook_created', { orgId, endpointId: id, host: hostOf(url) });
  return { id, event: input.event, createdAt: now };
}

/**
 * Zapier's unsubscribe. It removes only an endpoint this key's connection owns, in the key's org and mode, and
 * answers the same for an unknown id, another org's id and an already-deleted one: nothing to tell a caller.
 */
export async function unsubscribe(ctx: ServiceContext, access: ZapierAccess, id: string) {
  await withinHookBudget(ctx, access);
  const own = await getEndpoint(ctx.env.DB, fenceOf(access), id);
  if (own?.ownerConnectionId !== access.connectionId) return;
  const g = webhookGrant(ctx, access, 'owned.delete');
  g.delete('webhook_endpoints', {
    where: { id, owner_connection_id: access.connectionId },
    require: 'one',
    returning: ['id'],
  });
  auditEndpoint(
    ctx,
    g,
    { type: 'api_key', id: access.keyId },
    access,
    'webhook.endpoint.delete',
    id,
    { host: hostOf(own.url), owner: access.connectionId },
  );
  try {
    await commitEndpoint(g);
  } catch (error) {
    // Deleted a moment ago, by the Zap's other call or by an admin: the goal is met.
    if (!(error instanceof NotFoundError)) throw error;
  }
  ctx.log.info('zapier.hook_deleted', { orgId: own.orgId, endpointId: id });
}

/** Perform-list and sample data for a trigger: one built envelope of the event, redacted as every webhook sample is. */
export function sample(ctx: ServiceContext, access: ZapierAccess, event: WebhookEventType) {
  const { orgId, mode } = access.authority;
  return [
    buildEnvelope(
      sampleRow(event, { eventId: ctx.ids.id(), orgId, mode, now: ctx.clock.now() }),
      LATEST_WEBHOOK_API_VERSION,
      true,
    ),
  ];
}
