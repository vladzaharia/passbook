import { z } from 'zod';

export const PublishCatalogSchema = z.object({
  /** Existing subscriptions keep their prices, or move to the new version at their next period. */
  movePrices: z.enum(['none', 'next_period']),
  /** Whole days before a gating reduction reaches an org that is already on the plan. */
  noticeDays: z.number().int().min(0).max(365),
});

export const CatalogPublishStatusSchema = z.object({
  runId: z.string(),
  version: z.number().int(),
  kind: z.enum(['publish', 'retire']),
  status: z.enum(['running', 'done', 'failed']),
  movePrices: z.enum(['none', 'next_period']),
  noticeDays: z.number().int(),
  presetsTotal: z.number().int(),
  presetsDone: z.number().int(),
  current: z.string().nullable(),
  orgsMoved: z.number().int(),
  notices: z.number().int(),
  errorCode: z.string().nullable(),
  startedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
});

export type PublishCatalog = z.infer<typeof PublishCatalogSchema>;
export type CatalogPublishStatus = z.infer<typeof CatalogPublishStatusSchema>;

/** Hours a publish that raises a gate waits before it applies. */
export const CATALOG_HOLD_HOURS = 24;

export const CatalogImpactChangeSchema = z.object({
  key: z.string(),
  preset: z.string(),
  kind: z.enum(['off', 'down', 'on', 'up', 'changed']),
  /** Organizations on the plan. */
  orgs: z.number().int(),
});

export const CatalogImpactSchema = z.object({
  version: z.number().int(),
  /** Changes that are not strictly off or down: any of these holds the publish. */
  raises: z.number().int(),
  holdHours: z.number().int(),
  changes: z.array(CatalogImpactChangeSchema),
});

export const CatalogPublishHoldSchema = z.object({
  held: z.literal(true),
  holdId: z.string(),
  version: z.number().int(),
  movePrices: z.enum(['none', 'next_period']),
  noticeDays: z.number().int(),
  raises: z.array(z.string()),
  scheduledFor: z.number().int(),
  createdAt: z.number().int(),
  cancelledAt: z.number().int().nullable(),
  startedAt: z.number().int().nullable(),
});

/** A publish that raises a gate answers with the hold; any other starts its run at once. */
export const PublishResultSchema = z.union([CatalogPublishStatusSchema, CatalogPublishHoldSchema]);

export type CatalogImpact = z.infer<typeof CatalogImpactSchema>;
export type CatalogPublishHold = z.infer<typeof CatalogPublishHoldSchema>;
export type PublishResult = z.infer<typeof PublishResultSchema>;
