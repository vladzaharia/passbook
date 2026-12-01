import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { LinkSchema } from './connections-links.ts';
import { OpSchema } from './connections-ops.ts';

/** A stored connection of the org, as the tools offer it. */
export const ToolConnectionSchema = z.object({
  id: IdSchema,
  name: z.string(),
  webhook: z.boolean(),
  oauth: z.boolean(),
});
export const ToolConnectionListSchema = z.object({ items: z.array(ToolConnectionSchema) });

const OrgScopeSchema = z.object({ orgId: IdSchema.optional() });
const ConnectionRefSchema = IdSchema;

export const ToolConnectionQuerySchema = OrgScopeSchema;
export const ToolConnectionScopedQuerySchema = OrgScopeSchema.extend({
  connection: ConnectionRefSchema,
});

export const SampleBodySchema = OrgScopeSchema.extend({
  connection: ConnectionRefSchema,
  event: z.string().min(1).max(80),
  /** JSON text. */
  payload: z.string().min(1).max(16_000),
  /** Off sends a bad signature, to test rejection. */
  sign: z.boolean(),
});

export const ReplayBodySchema = OrgScopeSchema.extend({
  connection: ConnectionRefSchema,
  event: z.string().min(1).max(80),
  payload: z.string().min(1).max(16_000),
});

/** One signed sample delivery and what the connection's ingest handler answered. */
export const DeliverySchema = z.object({
  id: z.string(),
  connection: z.string(),
  event: z.string(),
  ref: z.string(),
  payload: z.string(),
  status: z.number().int(),
  accepted: z.boolean(),
  code: z.string().nullable(),
  /** The handler's own message when it refused. */
  message: z.string().nullable(),
  signed: z.boolean(),
  receivedAt: TimestampSchema,
  durationMs: z.number().int(),
});
export type ToolDelivery = z.infer<typeof DeliverySchema>;

export const ToolLinkListSchema = z.object({ items: z.array(LinkSchema) });
export const ToolOpListSchema = z.object({ items: z.array(OpSchema) });
export const RetryOpBodySchema = OrgScopeSchema.extend({
  connection: ConnectionRefSchema,
  opId: IdSchema,
});

export const OAUTH_OUTCOMES = ['grant', 'refuse', 'expire', 'slow', 'error'] as const;
export const OAuthRunBodySchema = OrgScopeSchema.extend({
  connection: ConnectionRefSchema,
  outcome: z.enum(OAUTH_OUTCOMES),
});
export const OAuthRunSchema = z.object({
  outcome: z.enum(OAUTH_OUTCOMES),
  state: z.enum(['connected', 'refused', 'expired', 'failed']),
  code: z.string().nullable(),
  scopes: z.array(z.string()),
  expiresAt: TimestampSchema.nullable(),
  durationMs: z.number().int(),
});
export type OAuthRun = z.infer<typeof OAuthRunSchema>;
