import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import {
  POCKET_ROW_IDS,
  PracticeRoundSchema,
  PracticeStepSchema,
  ROLE_CARD_ROW_IDS,
  TRAINING_MODULE_IDS,
  TRAINING_ROLE_IDS,
  type TrainingModuleId,
  TrainingModuleSchema,
  TrainingPresetSchema,
  TrainingRoleSchema,
} from './scan-practice-ids.ts';

export * from './scan-practice-ids.ts';

/** Staff training: setup, progress, sign-off and the kit print request. Frozen like the rest of n8-p0. */

/** "More practice" chapters in the scanner menu: any module can have one, so the id is a module id. */
export const PracticeChapterSchema = TrainingModuleSchema;
export type PracticeChapterId = TrainingModuleId;

/** What a practice run is: the round, a More practice chapter, the Rusty refresher or One more. */
export const PRACTICE_RUN_KINDS = ['round', 'chapter', 'rusty', 'one_more'] as const;
export const PracticeRunKindSchema = z.enum(PRACTICE_RUN_KINDS);
export type PracticeRunKind = z.infer<typeof PracticeRunKindSchema>;

/**
 * For fields a response carries: the lists above grow, so an older client reads a value it does not
 * know as a plain string and ignores it. Requests stay strict.
 */
const open = <T extends z.ZodType>(known: T) => z.union([known, z.string().min(1).max(64)]);

export const TRAINING_LIMITS = {
  /** House rules and Contacts: lines and characters per line. */
  textLines: 6,
  textLineChars: 80,
  /** Pocket card back rows that House rules may replace. */
  replacedBackRows: 2,
  copiesMax: 5,
  /** Idle time before the Start card offers Continue practice. */
  idleMs: 120_000,
  /** Days without a shift before the Start card offers Rusty practice. */
  rustyDays: 60,
} as const;

const TrainingTextSchema = z
  .array(z.string().max(TRAINING_LIMITS.textLineChars))
  .max(TRAINING_LIMITS.textLines);

export const RequirePracticeSchema = z.enum(['off', 'offer', 'required']);
export type RequirePractice = z.infer<typeof RequirePracticeSchema>;

const RowsSchema = (ids: readonly [string, ...string[]]) =>
  z.array(z.enum(ids)).max(TRAINING_LIMITS.replacedBackRows);

const TrainingSetupShape = {
  roles: z.array(TrainingRoleSchema).min(1).max(TRAINING_ROLE_IDS.length),
  preset: TrainingPresetSchema,
  /** Modules switched on by hand, on top of the preset and the auto-on rules. */
  modulesOn: z.array(TrainingModuleSchema).max(TRAINING_MODULE_IDS.length),
  /** Modules switched off by hand, whatever the preset or the setup says. */
  modulesOff: z.array(TrainingModuleSchema).max(TRAINING_MODULE_IDS.length),
  houseRules: TrainingTextSchema,
  contacts: TrainingTextSchema,
  /** Back rows House rules replace, at most two on each role's card. */
  replacedRows: z
    .object({
      scanner: RowsSchema(POCKET_ROW_IDS),
      desk: RowsSchema(ROLE_CARD_ROW_IDS.desk),
      kiosk: RowsSchema(ROLE_CARD_ROW_IDS.kiosk),
      manager: RowsSchema(ROLE_CARD_ROW_IDS.manager),
    })
    .partial(),
  requirePractice: RequirePracticeSchema,
};

const unique = (a: readonly string[]) => new Set(a).size === a.length;
const setupChecks = (v: {
  roles: readonly string[];
  modulesOn: readonly string[];
  modulesOff: readonly string[];
}) =>
  unique(v.roles) &&
  unique(v.modulesOn) &&
  unique(v.modulesOff) &&
  !v.modulesOn.some((m) => v.modulesOff.includes(m));
const SETUP_CHECK_MESSAGE = 'roles and modules are unique and no module is both on and off';

/** One session's training setup: roles, use type, module switches and the two free-text blocks. */
export const TrainingSetupSchema = z
  .object(TrainingSetupShape)
  .refine(setupChecks, { message: SETUP_CHECK_MESSAGE });
export type TrainingSetup = z.infer<typeof TrainingSetupSchema>;

/** The kit edition code: changes when the printed content for a setup changes ("Staff kit out of date"). */
export const KitEditionSchema = z.string().min(1).max(32);

/** The stored setup: who saved it, when, and the kit edition last printed from it. */
export const TrainingSetupRecordSchema = z
  .object({
    ...TrainingSetupShape,
    updatedAt: TimestampSchema,
    updatedBy: IdSchema,
    printedEdition: KitEditionSchema.nullable(),
  })
  .refine(setupChecks, { message: SETUP_CHECK_MESSAGE });
export type TrainingSetupRecord = z.infer<typeof TrainingSetupRecordSchema>;

export const PracticeStateSchema = z.enum(['not_started', 'in_progress', 'practised']);
export type PracticeState = z.infer<typeof PracticeStateSchema>;

/** One person's practice on one round. */
export const PracticeProgressSchema = z.object({
  staffId: IdSchema,
  round: PracticeRoundSchema,
  state: PracticeStateSchema,
  /** The run in progress, `null` when none. */
  run: PracticeRunKindSchema.nullable(),
  /** The step to continue from ("Continue practice · Step 5 of 11"); `null` when not in a run. */
  currentStep: open(PracticeStepSchema).nullable(),
  /** The More practice chapter in progress, `null` in the round. */
  chapter: open(PracticeChapterSchema).nullable(),
  /** Steps done in the current run; they reset at each chapter start. */
  stepsDone: z.array(open(PracticeStepSchema)),
  /** The kit edition the person practised on; `null` before the first run. */
  kitEdition: KitEditionSchema.nullable(),
  practisedAt: TimestampSchema.nullable(),
  updatedAt: TimestampSchema,
});
export type PracticeProgress = z.infer<typeof PracticeProgressSchema>;

export const YourCallAnswerSchema = z.enum(['let_in', 'not_let_in']);

/** One thing that happened in practice, sent as it happens. */
export const PracticeProgressUpdateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('step_done'), round: PracticeRoundSchema, step: PracticeStepSchema }),
  z.object({
    kind: z.literal('call_answered'),
    round: PracticeRoundSchema,
    step: PracticeStepSchema,
    answer: YourCallAnswerSchema,
  }),
  z.object({
    kind: z.literal('chapter_start'),
    round: PracticeRoundSchema,
    chapter: PracticeChapterSchema,
  }),
  z.object({
    kind: z.literal('chapter_reset'),
    round: PracticeRoundSchema,
    chapter: PracticeChapterSchema,
  }),
  z.object({
    kind: z.literal('run_start'),
    round: PracticeRoundSchema,
    run: PracticeRunKindSchema,
  }),
  z.object({ kind: z.literal('round_complete'), round: PracticeRoundSchema }),
]);
export type PracticeProgressUpdate = z.infer<typeof PracticeProgressUpdateSchema>;

export const PracticeSignOffSchema = z.object({
  staffId: IdSchema,
  round: PracticeRoundSchema,
  signedOffBy: IdSchema,
  signedOffAt: TimestampSchema,
});
export type PracticeSignOff = z.infer<typeof PracticeSignOffSchema>;

export const PracticeSignOffRequestSchema = z.object({
  rounds: z.array(PracticeRoundSchema).min(1),
});
export type PracticeSignOffRequest = z.infer<typeof PracticeSignOffRequestSchema>;

/** Undo a sign-off, and reset a person's practice on rounds. Same shape as the sign-off request. */
export const PracticeUndoSignOffRequestSchema = PracticeSignOffRequestSchema;
export type PracticeUndoSignOffRequest = PracticeSignOffRequest;
export const PracticeResetRequestSchema = PracticeSignOffRequestSchema;
export type PracticeResetRequest = PracticeSignOffRequest;

export const KIT_PIECE_IDS = ['door_guide', 'practice_pack', 'pocket_cards', 'kiosk_card'] as const;
export const KitPieceSchema = z.enum(KIT_PIECE_IDS);
export type KitPiece = z.infer<typeof KitPieceSchema>;

export const KIT_PAPER_SIZES = ['letter', 'legal', 'ledger', 'tabloid'] as const;
export const KitCoverSchema = z.enum(['panel', 'band', 'rule']);
export type KitCover = z.infer<typeof KitCoverSchema>;
export const KitSizeSchema = z.enum(['standard', 'large']);
export type KitSize = z.infer<typeof KitSizeSchema>;

const CopiesSchema = z.number().int().min(1).max(TRAINING_LIMITS.copiesMax);

/** The Print staff kit request: pieces, copies, the training setup and the tone controls. */
export const KitPrintRequestSchema = z.object({
  pieces: z
    .array(KitPieceSchema)
    .min(1)
    .max(KIT_PIECE_IDS.length)
    .refine(unique, { message: 'pieces are unique' }),
  /** Door guide copies per station. */
  stations: z.object({ door: CopiesSchema, desk: CopiesSchema, kiosk: CopiesSchema }).partial(),
  /** Pocket card copies per role on. */
  cards: z.partialRecord(TrainingRoleSchema, CopiesSchema),
  setup: TrainingSetupSchema,
  paper: z.enum(KIT_PAPER_SIZES),
  cardStock: z.enum(['badge_insert', 'cr80']),
  cover: KitCoverSchema,
  size: KitSizeSchema,
  motif: z.enum(['template_art', 'none']),
  greyscale: z.boolean().optional(),
});
export type KitPrintRequest = z.infer<typeof KitPrintRequestSchema>;
