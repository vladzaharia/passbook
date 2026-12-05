import { handleEmailEvent } from '../modules/delivery/email-events.ts';
import type { AppEnv } from '../platform/env.ts';
import { createJobContext } from '../platform/service-context.ts';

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
