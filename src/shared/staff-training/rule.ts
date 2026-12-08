import { SCAN_REFUSED_REASONS, type ScanReason } from '../contracts/scan-reasons.ts';
import type { ClientScanReason, SCAN_COPY } from '../copy/scan.ts';
/** The decision rule's structure. The words live in `copy/scan-practice.ts` under the same ids. */

export const RULE_IDS = ['in', 'decide', 'no', 'hold'] as const;
export type RuleId = (typeof RULE_IDS)[number];

export const RULE_TONES = ['green', 'yellow', 'red', 'grey'] as const;
export type RuleTone = (typeof RULE_TONES)[number];

export interface RuleRow {
  id: RuleId;
  tone: RuleTone;
  /** The outer silhouette on screen and on paper. */
  shape: 'circle' | 'triangle' | 'octagon' | 'rounded-square';
  /** Print texture of the verdict tag; colour is never the only channel. */
  print: 'solid' | 'hatch-45' | 'solid-dark' | 'dashed-outline';
  /** Inner mark. */
  mark: 'check' | 'exclamation' | 'cross' | 'pause-bars';
  icon: string;
  /** The lucide icon used where the custom shape cannot be. */
  fallbackIcon: string;
}

export const RULE: readonly RuleRow[] = [
  {
    id: 'in',
    tone: 'green',
    shape: 'circle',
    print: 'solid',
    mark: 'check',
    icon: 'verdict-in',
    fallbackIcon: 'circle-check',
  },
  {
    id: 'decide',
    tone: 'yellow',
    shape: 'triangle',
    print: 'hatch-45',
    mark: 'exclamation',
    icon: 'verdict-decide',
    fallbackIcon: 'triangle-alert',
  },
  {
    id: 'no',
    tone: 'red',
    shape: 'octagon',
    print: 'solid-dark',
    mark: 'cross',
    icon: 'verdict-no',
    fallbackIcon: 'octagon-x',
  },
  {
    id: 'hold',
    tone: 'grey',
    shape: 'rounded-square',
    print: 'dashed-outline',
    mark: 'pause-bars',
    icon: 'verdict-hold',
    fallbackIcon: 'square-pause',
  },
];

/** Reasons only the client makes; each reads grey. Typed against the app's list, so a rename breaks here. */
export const CLIENT_REASONS = [
  'network',
  'timeout',
  'unconfirmed',
  'still_unconfirmed',
  'server',
  'rate_limited',
  'forbidden',
  'saved_offline',
  'offline_decide',
  'quad_listed',
  'not_listed',
  'add_link',
] as const satisfies readonly ClientScanReason[];

/** Keys of `SCAN_OCCUPANCY_COPY`; each is a heads-up. A test keeps this list equal to the app's. */
export const OCCUPANCY_KEYS = [
  'zoneFull',
  'eventStillIn',
  'stillInRecent',
  'eventNotIn',
  'parentNotIn',
  'alreadyOut',
] as const;

/** A key of the app's verdict copy: a wire reason, a client reason or an occupancy line. */
export type ReasonKey =
  | ScanReason
  | (typeof CLIENT_REASONS)[number]
  | (typeof OCCUPANCY_KEYS)[number];

/** A key of `SCAN_COPY.actions`: the app's own button words. */
export type ActionKey = keyof typeof SCAN_COPY.actions;

/** The colour of a reason, from the app's classification (`contracts/scan-reasons.ts`), never stored. */
export function reasonTone(reason: ReasonKey): 'yellow' | 'red' | 'grey' {
  if ((SCAN_REFUSED_REASONS as readonly string[]).includes(reason)) return 'red';
  if ((CLIENT_REASONS as readonly string[]).includes(reason)) return 'grey';
  return 'yellow';
}

/**
 * A verdict a practice pass produces, named by the app's own copy: a reason key of `SCAN_REASON_COPY`
 * (or `SCAN_OCCUPANCY_COPY`), or the green words of `SCAN_COPY.verdict`. Print and app read the words
 * from there, never from here. The tone of a reason is derived by `verdict()`.
 */
export type VerdictRef =
  | { tone: 'green'; word: 'checkedIn' | 'checkedOut' }
  | { tone: 'yellow' | 'red' | 'grey'; reason: ReasonKey };

export function verdict(reason: ReasonKey): VerdictRef {
  return { tone: reasonTone(reason), reason };
}

/** What each button records (§2.2). The words are in the copy under the same ids. */
export const BUTTON_IDS = ['let_in', 'done', 'undo', 'ask_manager', 'manager_pin', 'seen'] as const;
export type ButtonId = (typeof BUTTON_IDS)[number];
