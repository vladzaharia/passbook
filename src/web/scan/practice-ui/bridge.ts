import { useEffect, useRef } from 'react';
import type { StepExit } from '../../../shared/staff-training/round-types.ts';
import {
  type ReasonKey,
  reasonTone,
  type VerdictRef,
} from '../../../shared/staff-training/rule.ts';
import type { ScanOutcome, ScanState } from '../machine/types.ts';
import type { PracticeStore } from '../practice/store.ts';
import type { CallAnswer } from '../practice/types.ts';

export const HELD_MS = 3000;

/** The verdict a real result shows, in the practice machine's words. */
export function verdictOf(o: ScanOutcome): VerdictRef {
  if (o.kind === 'ok') return { tone: 'green', word: 'checkedIn' };
  const reason = (o.reason ?? 'network') as ReasonKey;
  return { tone: reasonTone(reason), reason };
}

export const codeOf = (s: ScanState): string => {
  const l = s.loop;
  return 'input' in l ? (l.input.code ?? l.input.passId ?? '') : '';
};

/** The step exits the scanner's own state change proves (spec §3.2: beats tick on the real check). */
export function exitsBetween(prev: ScanState, next: ScanState, now: number): StepExit[] {
  const out: StepExit[] = [];
  if (!(prev.started && prev.camera === 'live') && next.started && next.camera === 'live')
    out.push('camera_live');
  if (prev.loop.s !== 'verdict' && next.loop.s === 'verdict') out.push('verdict');
  if (prev.loop.s === 'verdict' && next.loop.s !== 'verdict') {
    out.push('dismissed');
    if (now - prev.loop.since >= HELD_MS) out.push('held_3s');
  }
  if (prev.undo && !next.undo && next.loop.s === 'ready' && prev.loop.s === 'ready')
    out.push('undone');
  if (prev.overlay === 'lookup' && next.overlay !== 'lookup') out.push('lookup_closed');
  if (next.recent[0] !== prev.recent[0] && next.recent[0]?.outcome.kind === 'ok')
    out.push('checked_in');
  return out;
}

/** Your call: the trainee's answer is the real button they tapped on the real verdict. */
export function answerBetween(prev: ScanState, next: ScanState): CallAnswer | null {
  if (prev.loop.s === 'verdict' && next.loop.s !== 'verdict')
    return next.recent[0] !== prev.recent[0] && next.recent[0]?.outcome.kind === 'ok'
      ? 'let_in'
      : 'not_let_in';
  return null;
}

/** Feeds the practice machine from the scanner's state; the screens hold no round logic. */
export function usePracticeBridge(store: PracticeStore, s: ScanState, now: () => number) {
  const prev = useRef(s);
  useEffect(() => {
    const before = prev.current;
    prev.current = s;
    if (before === s) return;
    const t = now();
    if (before.loop.s !== 'checking' && s.loop.s === 'checking') store.scanned(codeOf(s));
    if (before.loop.s !== 'verdict' && s.loop.s === 'verdict')
      store.verdictShown(codeOf(s), verdictOf(s.loop.outcome));
    for (const exit of exitsBetween(before, s, t)) store.dispatch({ type: 'exit', exit, now: t });
    const answer = answerBetween(before, s);
    if (answer) store.dispatch({ type: 'answer', answer, now: t });
    const busy = Boolean(s.overlay === 'lookup' || s.block);
    if (busy !== Boolean(before.overlay === 'lookup' || before.block))
      store.dispatch({ type: 'busy', on: busy, now: t });
  }, [s, store, now]);
}
