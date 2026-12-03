import { z } from 'zod';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';
import {
  SubscribableEventTypeSchema,
  WEBHOOK_MAX_TEMPLATES,
  WebhookEventSchema,
} from './webhooks-events.ts';

/** Hooks one Zapier connection may own, in both modes together (the trigger of migration 0450 holds it). */
export const ZAPIER_MAX_HOOKS = 100;

/** The org, mode and connection a `zapier:hooks` key is bound to. */
export const ZapierMeSchema = z.object({
  orgId: IdSchema,
  orgName: z.string(),
  connectionId: IdSchema,
  mode: ModeSchema,
});

/** Zapier's REST hook: the URL its Zap listens on, the event, and an optional template filter. */
export const ZapierSubscribeSchema = z.object({
  hookUrl: z.string().url().max(2048),
  event: SubscribableEventTypeSchema,
  templateIds: z.array(IdSchema).min(1).max(WEBHOOK_MAX_TEMPLATES).optional(),
});

/** What Zapier keeps as `subscribeData`: the id to unsubscribe with. The hook URL is never returned. */
export const ZapierHookSchema = z.object({
  id: IdSchema,
  event: SubscribableEventTypeSchema,
  createdAt: TimestampSchema,
});

export const ZapierEventParamSchema = z.object({ event: SubscribableEventTypeSchema });
/** An array of one sample, which is what Zapier's perform-list reads. Samples hold no email, token or link. */
export const ZapierSampleListSchema = z.array(WebhookEventSchema);
