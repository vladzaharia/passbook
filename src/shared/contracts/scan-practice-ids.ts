import { z } from 'zod';

/** Ids of staff training: roles, presets, modules, card rows, rounds and steps. Frozen like the rest of n8-p0. */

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
  'livecode',
  'marquee',
] as const;
export const TrainingModuleSchema = z.enum(TRAINING_MODULE_IDS);
export type TrainingModuleId = z.infer<typeof TrainingModuleSchema>;

/** Scanner pocket card back rows. */
export const POCKET_ROW_IDS = [
  'no_phone',
  'email_no_code',
  'wont_scan',
  'back_again',
  'too_early',
  'wrong_day',
  'group',
  'photo_not_them',
  'screenshot',
  'offline',
  'printed_ticket',
  'full',
  'needs_manager',
  'guest',
  'tag',
  'balance',
  'pickup',
  'id_first',
  'old_code',
] as const;
export type PocketRowId = (typeof POCKET_ROW_IDS)[number];

/** Back rows of the Desk, Kiosk and Manager pocket cards. */
export const ROLE_CARD_ROW_IDS = {
  desk: [
    'no_phone',
    'family',
    'wrong_person',
    'undo',
    'whos_in',
    'mark_out',
    'kiosk_sent',
    'needs_manager',
  ],
  kiosk: ['open', 'close', 'lost_tablet'],
  manager: ['far_away', 'asked_pin', 'voided_paid', 'full', 'too_late', 'before_doors'],
} as const;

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
  'scanner.m_livecode',
  'scanner.m_printed',
  'scanner.m_capacity',
  'scanner.m_visitors',
  'scanner.m_tags',
  'scanner.m_badges',
  'scanner.m_counter',
  'scanner.m_pickup',
  'scanner.m_marquee',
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
  'approval.badge',
  'approval.remote',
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
