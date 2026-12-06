import { z } from 'zod';
import {
  KitEditionSchema,
  KitPrintRequestSchema,
  TrainingSetupRecordSchema,
  TrainingSetupSchema,
} from './scan-practice.ts';

/** The tone and paper controls a wizard remembers; the setup itself is stored beside them. */
export const KitControlsSchema = KitPrintRequestSchema.omit({ setup: true, greyscale: true });
export type KitControls = z.infer<typeof KitControlsSchema>;

/**
 * A session's saved Print staff kit choices. `controls` falls back to the org's latest choice and
 * then to null; `currentEdition` is the Door guide edition the saved setup would print now.
 */
export const TrainingSetupStateSchema = z.object({
  setup: TrainingSetupRecordSchema.nullable(),
  controls: KitControlsSchema.nullable(),
  currentEdition: KitEditionSchema.nullable(),
});
export type TrainingSetupState = z.infer<typeof TrainingSetupStateSchema>;

export const TrainingSetupSaveSchema = z.object({
  setup: TrainingSetupSchema,
  controls: KitControlsSchema,
  /** The kit is being printed from this setup: record the current edition as printed. */
  printed: z.boolean().default(false),
});
export type TrainingSetupSave = z.infer<typeof TrainingSetupSaveSchema>;
