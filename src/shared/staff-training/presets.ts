import type { TrainingModuleId, TrainingPresetId } from '../contracts/scan-practice.ts';
import type { ScanSetupPresetId } from './module-types.ts';
import type { BriefingId, PocketRowId } from './situations.ts';

export interface TrainingPresetDef {
  id: TrainingPresetId;
  /** Session setup presets this one follows, so it is picked automatically; empty means picked by hand. */
  follows: readonly ScanSetupPresetId[];
  /** Marker icon beside the preset name; `null` is a word only. */
  marker: string | null;
  /** Modules on, in the order their round steps and guide rows appear. */
  modules: readonly TrainingModuleId[];
  /** Briefing questions from the preset, after the modules' own. */
  briefing: readonly BriefingId[];
  /** Scanner pocket card back rows, in order. A row whose module is off is replaced by the next core row. */
  pocketRows: readonly PocketRowId[];
  cover: 'panel' | 'band' | 'rule';
  size: 'standard' | 'large';
}

export const TRAINING_PRESETS: readonly TrainingPresetDef[] = [
  {
    id: 'gym',
    follows: ['front_desk'],
    marker: 'dumbbell',
    modules: ['ins_outs', 'wrong_door', 'photo_name', 'visitors', 'approval'],
    briefing: ['too_early', 'photo_not_them', 'guest_yesterday'],
    pocketRows: [
      'no_phone',
      'email_no_code',
      'wont_scan',
      'back_again',
      'photo_not_them',
      'needs_manager',
    ],
    cover: 'panel',
    size: 'standard',
  },
  {
    id: 'events',
    follows: ['event_night'],
    marker: 'ticket',
    modules: ['ins_outs', 'wrong_door', 'groups', 'screenshots', 'printed', 'capacity'],
    briefing: ['already_in_stepped_out', 'voided_paid', 'screenshot'],
    pocketRows: ['screenshot', 'wrong_day', 'back_again', 'group', 'email_no_code', 'offline'],
    cover: 'panel',
    size: 'large',
  },
  {
    id: 'festivals',
    follows: ['gates'],
    marker: 'tent',
    modules: ['ins_outs', 'wrong_door', 'groups', 'screenshots', 'printed', 'offline'],
    briefing: ['wrong_day', 'network_down_queue', 'already_in_stepped_out'],
    pocketRows: ['wrong_day', 'offline', 'back_again', 'group', 'screenshot', 'wont_scan'],
    cover: 'band',
    size: 'large',
  },
  {
    id: 'clubs',
    follows: ['club'],
    marker: 'martini',
    modules: ['capacity', 'ins_outs', 'screenshots', 'approval', 'house_rules'],
    briefing: ['full_queue', 'screenshot', 'voided_upset'],
    pocketRows: ['id_first', 'full', 'screenshot', 'back_again', 'needs_manager', 'offline'],
    cover: 'panel',
    size: 'large',
  },
  {
    id: 'conferences',
    follows: ['conference'],
    marker: 'presentation',
    modules: ['wrong_door', 'photo_name', 'printed', 'capacity', 'pickup'],
    briefing: ['wrong_day', 'session_full', 'name_no_phone'],
    pocketRows: [
      'wrong_day',
      'no_phone',
      'printed_ticket',
      'full',
      'photo_not_them',
      'email_no_code',
    ],
    cover: 'band',
    size: 'standard',
  },
  {
    id: 'attractions',
    follows: ['capacity'],
    marker: 'ferris-wheel',
    modules: ['wrong_door', 'groups', 'capacity', 'printed', 'ins_outs'],
    briefing: ['early_for_slot', 'family_bigger', 'full'],
    pocketRows: ['too_early', 'group', 'full', 'printed_ticket', 'back_again', 'email_no_code'],
    cover: 'panel',
    size: 'standard',
  },
  {
    id: 'building',
    follows: ['venue'],
    marker: 'building-2',
    modules: ['photo_name', 'tags', 'badges', 'visitors', 'wrong_door', 'approval'],
    briefing: ['photo_not_them', 'visitor_no_host', 'fire_alarm'],
    pocketRows: ['photo_not_them', 'tag', 'guest', 'too_early', 'needs_manager', 'no_phone'],
    cover: 'rule',
    size: 'standard',
  },
  {
    id: 'campus',
    follows: [],
    marker: 'school',
    modules: ['photo_name', 'tags', 'visitors', 'wrong_door', 'ins_outs'],
    briefing: ['photo_not_them', 'guest_ended', 'tag_wont_read'],
    pocketRows: ['photo_not_them', 'tag', 'guest', 'too_early', 'back_again', 'no_phone'],
    cover: 'rule',
    size: 'standard',
  },
  {
    id: 'coworking',
    follows: [],
    marker: 'user-round-plus',
    modules: ['visitors', 'wrong_door', 'photo_name', 'tags'],
    briefing: ['visitor_early', 'guest_no_member', 'no_visits_left'],
    pocketRows: ['guest', 'too_early', 'photo_not_them', 'tag', 'no_phone', 'email_no_code'],
    cover: 'rule',
    size: 'standard',
  },
  {
    id: 'counter',
    follows: ['counter', 'pickup'],
    marker: 'store',
    modules: ['counter', 'pickup', 'photo_name'],
    briefing: ['not_enough_balance', 'someone_else_collecting', 'card_full'],
    pocketRows: ['balance', 'pickup', 'photo_not_them', 'no_phone', 'wont_scan', 'email_no_code'],
    cover: 'panel',
    size: 'standard',
  },
  {
    id: 'custom',
    follows: [],
    marker: null,
    modules: [],
    briefing: ['already_in', 'voided', 'grey'],
    pocketRows: [
      'no_phone',
      'email_no_code',
      'wont_scan',
      'back_again',
      'offline',
      'needs_manager',
    ],
    cover: 'panel',
    size: 'standard',
  },
];

export const PRESET_BY_ID = Object.fromEntries(TRAINING_PRESETS.map((p) => [p.id, p])) as Record<
  TrainingPresetId,
  TrainingPresetDef
>;
