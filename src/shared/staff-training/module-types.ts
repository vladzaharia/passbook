import type {
  PracticeChapterId,
  PracticeStepId,
  TrainingModuleId,
  TrainingRole,
} from '../contracts/scan-practice.ts';
import type { SCAN_SETUP_PRESET_IDS } from '../scan-setup-preset-ids.ts';
import type { ActionKey, ReasonKey } from './rule.ts';
import type { PocketRowId } from './situations.ts';

export type ScanSetupPresetId = (typeof SCAN_SETUP_PRESET_IDS)[number];

/** Signals the session's own settings and templates make true. */
export const SESSION_SIGNALS = [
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

/** The org-level signals (SK26), read for the session's org and mode. Module signals turn a module on; role signals only recommend a role. */
export const ORG_SIGNALS = [
  'livecode_in_use',
  'marquee_paired',
  'lobby_paired',
  'operator_paired',
  'managers_set',
  'tags_linked',
  'guest_codes',
  'prints_issued',
] as const;

/** What the setup says, as data. A module is auto-on when any listed signal holds or the session follows a listed preset. */
export const SETUP_SIGNALS = [...SESSION_SIGNALS, ...ORG_SIGNALS] as const;
export type SetupSignal = (typeof SETUP_SIGNALS)[number];

/** The role a signal recommends. A role is not a module: it has no switch here. */
export const ROLE_SIGNALS = {
  kiosk: 'lobby_paired',
  desk: 'operator_paired',
  manager: 'managers_set',
} as const satisfies Partial<Record<TrainingRole, SetupSignal>>;

/** Entitlement a module needs; off for the org means plan-gated.  */
export const MODULE_PLAN_KEY = {
  livecode: 'passes.rolling',
  marquee: 'scanning.display',
  approval: 'scanning.approvals',
  tags: 'nfc.tags',
  // A tier of a level key: `key:tier`. The server reads it as "the plan includes `key` at `tier` or above".
  ins_outs: 'scanning.rules:inout',
  capacity: 'scanning.rules:capacity',
} as const satisfies Partial<Record<TrainingModuleId, string>>;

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
