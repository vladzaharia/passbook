import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

/** Staff training: setup, rounds, progress, sign-off and the kit print request. Frozen like the rest of n8-p0. */

export const TRAINING_ROLE_IDS = ['scanner', 'desk', 'kiosk', 'manager'] as const;
export const TrainingRoleSchema = z.enum(TRAINING_ROLE_IDS);
export type TrainingRole = z.infer<typeof TrainingRoleSchema>;

export const TRAINING_PRESET_IDS = [
  'gym',
  'events',
  'festivals',
  'clubs',
  'conferences',
  'attractions',
  'building',
  'campus',
  'coworking',
  'counter',
  'custom',
] as const;
export const TrainingPresetSchema = z.enum(TRAINING_PRESET_IDS);
export type TrainingPresetId = z.infer<typeof TrainingPresetSchema>;

export const TRAINING_MODULE_IDS = [
  'ins_outs',
  'wrong_door',
  'groups',
  'photo_name',
  'screenshots',
  'offline',
  'printed',
  'capacity',
  'approval',
  'visitors',
  'tags',
  'badges',
  'counter',
  'pickup',
  'house_rules',
] as const;
export const TrainingModuleSchema = z.enum(TRAINING_MODULE_IDS);
export type TrainingModuleId = z.infer<typeof TrainingModuleSchema>;

export const PRACTICE_ROUND_IDS = ['scanner', 'desk', 'approval', 'kiosk'] as const;
export const PracticeRoundSchema = z.enum(PRACTICE_ROUND_IDS);
export type PracticeRound = z.infer<typeof PracticeRoundSchema>;

/** Scanner round steps: the base steps of the round, then one step per module that has one. */
export const SCANNER_STEP_IDS = [
  'scanner.start',
  'scanner.green',
  'scanner.yellow',
  'scanner.undo',
  'scanner.red',
  'scanner.your_call',
  'scanner.m_ins_outs',
  'scanner.m_wrong_door',
  'scanner.m_groups',
  'scanner.m_screenshots',
  'scanner.m_printed',
  'scanner.m_capacity',
  'scanner.m_visitors',
  'scanner.m_tags',
  'scanner.m_badges',
  'scanner.m_counter',
  'scanner.m_pickup',
  'scanner.not_found',
  'scanner.wont_scan',
  'scanner.manager',
  'scanner.grey',
  'scanner.your_turn',
] as const;
export const DESK_STEP_IDS = [
  'desk.find',
  'desk.scan',
  'desk.problems',
  'desk.whos_in',
  'desk.family',
  'desk.notes',
  'desk.accepted',
  'desk.your_turn',
] as const;
export const APPROVAL_STEP_IDS = [
  'approval.ask',
  'approval.pin',
  'approval.your_call',
  'approval.who_decides',
  'approval.your_turn',
] as const;
export const KIOSK_STEP_IDS = [
  'kiosk.set_out',
  'kiosk.guest_view',
  'kiosk.refusal',
  'kiosk.hours',
  'kiosk.help',
  'kiosk.close',
  'kiosk.recover',
] as const;
export const PRACTICE_STEP_IDS = [
  ...SCANNER_STEP_IDS,
  ...DESK_STEP_IDS,
  ...APPROVAL_STEP_IDS,
  ...KIOSK_STEP_IDS,
] as const;
export const PracticeStepSchema = z.enum(PRACTICE_STEP_IDS);
export type PracticeStepId = z.infer<typeof PracticeStepSchema>;

/** "More practice" chapters in the scanner menu. */
export const PRACTICE_CHAPTER_IDS = ['ins_outs', 'groups', 'offline'] as const;
export const PracticeChapterSchema = z.enum(PRACTICE_CHAPTER_IDS);
export type PracticeChapterId = z.infer<typeof PracticeChapterSchema>;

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

/** One session's training setup: roles, use type, module switches and the two free-text blocks. */
export const TrainingSetupSchema = z.object({
  roles: z.array(TrainingRoleSchema),
  preset: TrainingPresetSchema,
  /** Modules switched on by hand, on top of the preset and the auto-on rules. */
  modulesOn: z.array(TrainingModuleSchema),
  /** Modules switched off by hand, whatever the preset or the setup says. */
  modulesOff: z.array(TrainingModuleSchema),
  houseRules: TrainingTextSchema,
  contacts: TrainingTextSchema,
  /** Pocket card back rows House rules replace, at most two. */
  replacedRows: z.array(z.string()).max(TRAINING_LIMITS.replacedBackRows),
  requirePractice: RequirePracticeSchema,
});
export type TrainingSetup = z.infer<typeof TrainingSetupSchema>;

export const PracticeStateSchema = z.enum(['not_started', 'in_progress', 'practised']);
export type PracticeState = z.infer<typeof PracticeStateSchema>;

/** One person's practice on one round. */
export const PracticeProgressSchema = z.object({
  staffId: IdSchema,
  round: PracticeRoundSchema,
  state: PracticeStateSchema,
  /** Steps done in the current run; they reset at each chapter start. */
  stepsDone: z.array(PracticeStepSchema),
  practisedAt: TimestampSchema.nullable(),
  updatedAt: TimestampSchema,
});
export type PracticeProgress = z.infer<typeof PracticeProgressSchema>;

export const PracticeProgressUpdateSchema = z.object({
  round: PracticeRoundSchema,
  step: PracticeStepSchema,
});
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
  pieces: z.array(KitPieceSchema).min(1),
  /** Door guide copies per station. */
  stations: z.object({ door: CopiesSchema, desk: CopiesSchema, kiosk: CopiesSchema }).partial(),
  /** Pocket card copies per role on. */
  cards: z.record(TrainingRoleSchema, CopiesSchema),
  setup: TrainingSetupSchema,
  paper: z.enum(KIT_PAPER_SIZES),
  cardStock: z.enum(['badge_insert', 'cr80']),
  cover: KitCoverSchema,
  size: KitSizeSchema,
  motif: z.enum(['template_art', 'none']),
  greyscale: z.boolean().optional(),
});
export type KitPrintRequest = z.infer<typeof KitPrintRequestSchema>;
