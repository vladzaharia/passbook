import { z } from 'zod';
import { SETUP_SIGNALS } from '../staff-training/module-types.ts';
import {
  KitEditionSchema,
  KitPrintRequestSchema,
  TrainingSetupRecordSchema,
  TrainingSetupSchema,
} from './scan-practice.ts';
import { TrainingModuleSchema, TrainingRoleSchema } from './scan-practice-ids.ts';

/** The tone and paper controls a wizard remembers; the setup itself is stored beside them. */
export const KitControlsSchema = KitPrintRequestSchema.omit({ setup: true, greyscale: true });
export type KitControls = z.infer<typeof KitControlsSchema>;

/** A response field the lists grow into: an older client reads an id it does not know as a string and ignores it. */
const open = <T extends z.ZodType>(known: T) => z.union([known, z.string().min(1).max(64)]);

/** Why a module or role cannot be on: the plan lacks it (`plan`, with its entitlement `key` and the plan that includes it), or the session cannot support it. */
export const ModuleGateSchema = z.object({
  kind: open(z.enum(['plan', 'setup'])),
  key: z.string().max(64).optional(),
  plan: z.string().max(64).optional(),
});

/** One guide module for the session: on, recommended by the setup, and why. Plan-gated modules are listed, never recommended. */
export const ModuleStateSchema = z.object({
  id: open(TrainingModuleSchema),
  on: z.boolean(),
  recommended: z.boolean(),
  reasons: z
    .array(
      z.object({
        signal: open(z.enum(SETUP_SIGNALS)),
        count: z.number().int().min(0).max(100).optional(),
      }),
    )
    .max(SETUP_SIGNALS.length),
  gate: ModuleGateSchema.nullable(),
});
export type ModuleStateView = z.infer<typeof ModuleStateSchema>;

/** One staff role: whether the saved setup has it, whether the setup recommends it, and a plan gate. */
export const RoleStateSchema = z.object({
  id: open(TrainingRoleSchema),
  on: z.boolean(),
  recommended: z.boolean(),
  gate: ModuleGateSchema.nullable(),
});
export type RoleStateView = z.infer<typeof RoleStateSchema>;

/** What the session can support: lets the wizard show a module off with its reason. */
export const TrainingFactsSchema = z.object({
  signals: z.array(z.enum(SETUP_SIGNALS)).max(SETUP_SIGNALS.length),
  /** A Lobby is paired to the session. */
  lobby: z.boolean(),
  /** Counts behind the signals that carry one, capped at 100. */
  counts: z.record(z.string().max(64), z.number().int().min(0).max(100)).optional(),
  /** `nfc.enabled`: off drops the phone-tap line from the kit. */
  phoneTap: z.boolean().optional(),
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
  /** Every visible guide module with its state; always present, whether or not a setup is saved. */
  modules: z.array(ModuleStateSchema).max(32),
  roles: z.array(RoleStateSchema).max(8),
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
