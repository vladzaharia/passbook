import { BillingInboundEventSchema } from '../../../shared/contracts/billing-provider.ts';
import { BillingProviderNotFound, WebhookSignatureInvalid } from '../../billing/errors.ts';
import { mintVerifiedInbound } from '../../billing/inbound-token.ts';
import { providerDefinition, providerFor } from '../../billing/registry.ts';
import { AppError } from '../../platform/errors.ts';
import { createSafeFetch } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ingestEvents } from './repo-inbound-ingest.ts';

/** Unknown, or a provider with no webhooks (manual): the same 404, decided before the body is read. */
export function requireWebhookProvider(provider: string): void {
  let hooks = false;
  try {
    hooks = providerDefinition(provider).capabilities.webhooks;
  } catch (error) {
    if (!(error instanceof BillingProviderNotFound)) throw error;
  }
  if (!hooks) throw new BillingProviderNotFound();
}

/**
 * Verifies, normalizes and stores one delivery, then queues an apply job per new event. The answer is the
 * same for new and duplicate deliveries, so the provider stops retrying.
 */
export async function receiveBillingWebhook(
  ctx: ServiceContext,
  provider: string,
  headers: Headers,
  body: Uint8Array,
): Promise<void> {
  const now = ctx.clock.now();
  const api = providerFor(
    ctx.env as unknown as Record<string, unknown>,
    { fetch: createSafeFetch(), log: ctx.log },
    provider,
  );
  let verified: ReturnType<typeof mintVerifiedInbound>;
  try {
    const payload = await api.verifyWebhook(
      { now, idempotencyKey: '' },
      { headers, body, receivedAt: now },
    );
    verified = mintVerifiedInbound({ provider, ...payload });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.warn('billing.webhook_signature', { code: 'WEBHOOK_SIGNATURE_INVALID', provider });
    throw new WebhookSignatureInvalid();
  }
  const events = api.normalize(verified);
  const parsed = BillingInboundEventSchema.array().safeParse(events);
  if (!parsed.success) {
    ctx.log.error('billing.inbound_invalid', { code: 'BILLING_INBOUND_INVALID', provider });
    return;
  }
  const ids = await ingestEvents(ctx, verified, parsed.data, now);
  for (const eventId of ids) ctx.waitUntil(ctx.env.JOBS.send({ kind: 'billing.inbound', eventId }));
}
