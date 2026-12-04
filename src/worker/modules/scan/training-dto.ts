import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../../../shared/contracts/common.ts';
import { ScanRoleSchema } from '../../../shared/contracts/scan.ts';
import {
  PracticeProgressSchema,
  PracticeRoundSchema,
  PracticeSignOffSchema,
  PracticeStateSchema,
} from '../../../shared/contracts/scan-practice.ts';

/** One chip of the Trained column: a round, whether the person's role needs it, and where they are. */
export const TrainingRoundStatusSchema = z.object({
  round: PracticeRoundSchema,
  needed: z.boolean(),
  state: PracticeStateSchema,
  practisedAt: TimestampSchema.nullable(),
  signedOff: z
    .object({
      by: IdSchema,
      byName: z.string().nullable().describe('The signing user’s name; null when they have none.'),
      at: TimestampSchema,
    })
    .nullable(),
});
export type TrainingRoundStatus = z.infer<typeof TrainingRoundStatusSchema>;

export const TrainingStaffRowSchema = z.object({
  staffId: IdSchema,
  name: z.string(),
  role: ScanRoleSchema,
  disabledAt: TimestampSchema.nullable(),
  rounds: z.array(TrainingRoundStatusSchema),
});
export type TrainingStaffRow = z.infer<typeof TrainingStaffRowSchema>;

export const TRAINING_FILTERS = ['not_practised', 'not_signed_off'] as const;
export const TrainingFilterSchema = z.enum(TRAINING_FILTERS);
export type TrainingFilter = z.infer<typeof TrainingFilterSchema>;

export const TrainingListQuerySchema = z.object({
  orgId: IdSchema,
  filter: TrainingFilterSchema.optional(),
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().max(300).optional(),
});

export const TrainingListSchema = z.object({
  items: z.array(TrainingStaffRowSchema),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().optional(),
});

/** One person: the chips plus the stored progress and sign-offs behind them. */
export const TrainingDetailSchema = TrainingStaffRowSchema.extend({
  progress: z.array(PracticeProgressSchema),
  signOffs: z.array(PracticeSignOffSchema),
});
export type TrainingDetail = z.infer<typeof TrainingDetailSchema>;

export const TrainingProgressListSchema = z.object({ items: z.array(PracticeProgressSchema) });
