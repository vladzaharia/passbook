import { z } from 'zod';
import { classifyD1Error } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createJobContext, type ServiceContext } from '../../platform/service-context.ts';
import { recipientKey } from './recipient-key.ts';
import { insertSuppression, type SuppressionReason } from './repo-suppression.ts';

/** Email Sending event subscription target (wrangler.jsonc `queues.consumers`). */
export const EMAIL_EVENTS_QUEUE = 'wallet-email-events';

const BOUNCED = 'cf.email.sending.message.bounced';
const COMPLAINED = 'cf.email.sending.message.complained';

const Envelope = z.object({
  type: z.string(),
  source: z.object({ domain: z.string().min(1) }),
  payload: z.object({
    eventId: z.string().optional(),
    recipient: z.string().min(3),
    bounce: z.object({ type: z.enum(['hard', 'soft']) }).optional(),
  }),
});

/** An Email Sending event body, as the dead-letter consumer sees it. */
export const isEmailEventBody = (body: unknown): boolean =>
  Envelope.safeParse(body).success && /^cf\.email\.sending\./.test((body as { type: string }).type);

const senderDomain = (env: Pick<AppEnv, 'EMAIL_FROM'>) =>
  env.EMAIL_FROM.slice(env.EMAIL_FROM.lastIndexOf('@') + 1).toLowerCase();

/**
 * One Email Sending event. Hard bounces and complaints suppress the recipient platform-wide; soft
 * bounces, other event types, foreign sending domains and malformed bodies are logged and dropped.
 * Never logs the address. Throws only when the write fails (the queue retries).
 */
export async function handleEmailEvent(ctx: ServiceContext, body: unknown): Promise<void> {
  const parsed = Envelope.safeParse(body);
  if (!parsed.success) {
    ctx.log.warn('email.event_invalid', { code: 'EMAIL_EVENT_INVALID' });
    return;
  }
  const { type, source, payload } = parsed.data;
  if (type !== BOUNCED && type !== COMPLAINED) {
    ctx.log.info('email.event_ignored', { code: 'EMAIL_EVENT_IGNORED', type });
    return;
  }
  if (source.domain.toLowerCase() !== senderDomain(ctx.env)) {
    ctx.log.warn('email.event_foreign_domain', { code: 'EMAIL_EVENT_FOREIGN_DOMAIN' });
    return;
  }
  let reason: SuppressionReason = 'complaint';
  if (type === BOUNCED) {
    if (!payload.bounce) {
      ctx.log.warn('email.event_invalid', { code: 'EMAIL_EVENT_INVALID' });
      return;
    }
    if (payload.bounce.type === 'soft') {
      ctx.log.info('email.soft_bounce', { code: 'EMAIL_SOFT_BOUNCE', eventId: payload.eventId });
      return;
    }
    // A tagged address bounces on its own; the suppression key is the whole mailbox, so it is left alone.
    if (payload.recipient.slice(0, payload.recipient.lastIndexOf('@')).includes('+')) {
      ctx.log.info('email.bounce_tagged_address', {
        code: 'EMAIL_BOUNCE_TAGGED_ADDRESS',
        eventId: payload.eventId,
      });
      return;
    }
    reason = 'bounce';
  }
  try {
    await insertSuppression(ctx.env.DB, {
      id: ctx.ids.id(),
      scope: 'platform',
      orgId: null,
      recipientKey: await recipientKey(ctx.env, payload.recipient),
      reason,
      now: ctx.clock.now(),
    });
  } catch (error) {
    // A write the database refuses will refuse again: log it and ack. Anything else is retried.
    const refused = classifyD1Error(error);
    if (!refused) throw error;
    ctx.log.error('email.event_refused', {
      code: 'EMAIL_EVENT_REFUSED',
      kind: refused.kind,
      eventId: payload.eventId,
    });
    return;
  }
  ctx.log.info('email.suppressed_by_event', {
    code: 'EMAIL_SUPPRESSED_BY_EVENT',
    reason,
    eventId: payload.eventId,
  });
}

/** Queue consumer: every message is acked; a failed write is retried with the queue's own limits. */
export async function handleEmailEvents(
  batch: MessageBatch<unknown>,
  env: AppEnv,
  ctx: ExecutionContext,
): Promise<void> {
  const base = createJobContext(env, 'email.events', { ctx });
  for (const message of batch.messages) {
    try {
      await handleEmailEvent(base, message.body);
      message.ack();
    } catch (error) {
      base.log.error('email.event_failed', {
        code: 'EMAIL_EVENT_FAILED',
        attempts: message.attempts,
        error,
      });
      message.retry({ delaySeconds: 30 });
    }
  }
}
