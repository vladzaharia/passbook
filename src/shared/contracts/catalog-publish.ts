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
