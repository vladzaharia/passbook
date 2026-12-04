import type {
  PracticeChapterId,
  PracticeStepId,
  TrainingModuleId,
} from '../contracts/scan-practice.ts';
import type { SCAN_SETUP_PRESET_IDS } from '../scan-setup-preset-ids.ts';
import type { ActionKey, ReasonKey } from './rule.ts';
import type { PocketRowId } from './situations.ts';

export type ScanSetupPresetId = (typeof SCAN_SETUP_PRESET_IDS)[number];

/** What the setup says, as data. A module is auto-on when any listed signal holds or the session follows a listed preset. */
export const SETUP_SIGNALS = [
  'checkin_limited',
  'tracks_in_out',
  'event_pinned',
  'hours_set',
  'several_doors',
  'bundle_template',
  'show_photo',
  'offline_decide_or_list',
  'print_design_template',
  'counted_place',
  'hard_limit',
  'produces_needs_approval',
  'guest_template',
  'tags_on',
  'badge_signin',
  'badge_template',
  'stamp_store_coupon_template',
  'pickup_template',
] as const;
export type SetupSignal = (typeof SETUP_SIGNALS)[number];

export interface AutoOn {
  signals: readonly SetupSignal[];
  setupPresets: readonly ScanSetupPresetId[];
}

export interface TrainingModuleDef {
  id: TrainingModuleId;
  autoOn: AutoOn;
  /** Reason keys of the app's copy (`SCAN_REASON_COPY`, `SCAN_OCCUPANCY_COPY`) this module teaches. */
  reasons: readonly ReasonKey[];
  /** Buttons the module teaches, by key of the app's `SCAN_COPY.actions`; the words come from there. */
  actions: readonly ActionKey[];
  /** The scanner round step the module adds or touches; `null` when it has none. */
  roundStep: PracticeStepId | null;
  /** The More practice chapter the module has, if any; a chapter id is its module's id. */
  chapter: PracticeChapterId | null;
  /** Door guide page 2 row icon; `null` for the free-text block. */
  guideIcon: string | null;
  /** The Scanner pocket card back row; `null` when the module has none. */
  pocketRow: PocketRowId | null;
}
