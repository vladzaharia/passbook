import { z } from 'zod';
import { SETUP_SIGNALS } from '../staff-training/module-types.ts';
import {
  KitEditionSchema,
  KitPrintRequestSchema,
  TrainingSetupRecordSchema,
  TrainingSetupSchema,
} from './scan-practice.ts';

/** The tone and paper controls a wizard remembers; the setup itself is stored beside them. */
export const KitControlsSchema = KitPrintRequestSchema.omit({ setup: true, greyscale: true });
export type KitControls = z.infer<typeof KitControlsSchema>;

/** What the session can support: lets the wizard show a module off with its reason. */
export const TrainingFactsSchema = z.object({
  signals: z.array(z.enum(SETUP_SIGNALS)).max(SETUP_SIGNALS.length),
  /** A Lobby is paired to the session. */
  lobby: z.boolean(),
});
export type TrainingFacts = z.infer<typeof TrainingFactsSchema>;

export const TrainingFactsQuerySchema = z.object({ facts: z.enum(['1']).optional() });

/**
 * A session's saved Print staff kit choices. `controls` falls back to the org's latest choice and
 * then to null; `currentEdition` is the Door guide edition the saved setup would print now.
 */
export const TrainingSetupStateSchema = z.object({
  setup: TrainingSetupRecordSchema.nullable(),
  controls: KitControlsSchema.nullable(),
  currentEdition: KitEditionSchema.nullable(),
  /** Only with `?facts=1`. */
  facts: TrainingFactsSchema.optional(),
});
export type TrainingSetupState = z.infer<typeof TrainingSetupStateSchema>;

export const TrainingSetupSaveSchema = z.object({
  setup: TrainingSetupSchema,
  controls: KitControlsSchema,
  /** The kit is being printed from this setup: record the current edition as printed. */
  printed: z.boolean().default(false),
});
export type TrainingSetupSave = z.infer<typeof TrainingSetupSaveSchema>;
