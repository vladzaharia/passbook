import type { TrainingModuleId } from '../../../shared/contracts/scan-practice-ids.ts';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import {
  OCCUPANCY_KEYS,
  type ReasonKey,
  reasonTone,
  type VerdictRef,
  verdict,
} from '../../../shared/staff-training/rule.ts';
import { type TagWords, verdictWords } from './staff-kit-practice-copy.ts';

/** Reasons that need a module on; the rest any session can produce. Order: the most common line of a heading first. */
const NEEDS: Partial<Record<ReasonKey, TrainingModuleId[]>> = {
  still_inside: ['ins_outs'],
  not_inside: ['ins_outs'],
  eventStillIn: ['ins_outs'],
  stillInRecent: ['ins_outs'],
  eventNotIn: ['ins_outs'],
  parentNotIn: ['ins_outs'],
  alreadyOut: ['ins_outs'],
  capacity_full: ['capacity'],
  zoneFull: ['capacity'],
  needs_approval: ['approval'],
  tag_lost: ['tags'],
  tag_not_allowed: ['tags'],
  tag_invalid: ['tags'],
  tag_expired: ['tags'],
  code_expired: ['badges'],
  code_used: ['badges'],
  level_too_low: ['badges'],
  rolling_failed: ['badges'],
  rolling_static: ['badges'],
  print_replaced: ['printed'],
  print_voided: ['printed'],
  guest_expired: ['visitors'],
  guest_visits_used: ['visitors'],
  wrong_event: ['wrong_door'],
  zone_not_included: ['wrong_door'],
  outside_hours: ['wrong_door'],
  no_balance: ['counter', 'pickup'],
  card_full: ['counter', 'pickup'],
  limit_reached: ['counter', 'pickup'],
  saved_offline: ['offline'],
  offline_decide: ['offline'],
  not_listed: ['offline'],
};

/** The offline mode each offline verdict belongs to (`stop` shows the plain network error instead). */
const OFFLINE_MODE: Partial<Record<ReasonKey, OfflineMode>> = {
  saved_offline: 'list',
  not_listed: 'list',
  offline_decide: 'decide',
  network: 'stop',
};

/** Verdicts only a test scanner or the app's own states give; a practice session shows none of them. */
const NEVER = new Set<ReasonKey>([
  'live_pass',
  'managed_elsewhere',
  'check_required',
  'stale',
  'in_progress',
  'choose',
  'rate_limited',
  'forbidden',
  'add_link',
]);

const ALL = [...Object.keys(SCAN_REASON_COPY), ...OCCUPANCY_KEYS] as ReasonKey[];

export interface SayVerdict {
  ref: VerdictRef;
  words: TagWords;
}

/** The verdicts of one colour this session can produce, each heading once (the first line of a heading wins). */
export function sayVerdicts(
  tone: 'yellow' | 'red' | 'grey',
  modules: readonly TrainingModuleId[],
  template: string,
  offline: OfflineMode = 'list',
): SayVerdict[] {
  const seen = new Set<string>();
  const out: SayVerdict[] = [];
  for (const k of ALL) {
    if (NEVER.has(k) || reasonTone(k) !== tone) continue;
    const mode = OFFLINE_MODE[k];
    if (mode && mode !== offline) continue;
    const need = NEEDS[k];
    if (need && !need.some((m) => modules.includes(m))) continue;
    const ref = verdict(k);
    const w = verdictWords(ref, { template, place: '', zone: 'the zone' });
    const head = w.head.trim().replace(/^./, (c) => c.toUpperCase());
    const words = { ...w, head, sub: w.sub.trim() };
    if (seen.has(words.head)) continue;
    seen.add(words.head);
    out.push({ ref, words });
  }
  return out;
}
