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

/**
 * A verdict a practice pass produces, named by the app's own copy: a reason key of `SCAN_REASON_COPY`
 * (or `SCAN_OCCUPANCY_COPY`), or the green words of `SCAN_COPY.verdict`. Print and app read the words
 * from there, never from here.
 */
export type VerdictRef =
  | { tone: 'green'; word: 'checkedIn' | 'checkedOut' }
  | { tone: 'yellow' | 'red' | 'grey'; reason: string };

/** What each button records (§2.2). The words are in the copy under the same ids. */
export const BUTTON_IDS = ['let_in', 'done', 'undo', 'ask_manager', 'manager_pin', 'seen'] as const;
export type ButtonId = (typeof BUTTON_IDS)[number];
