import { useEffect, useRef } from 'react';
import type { StepExit } from '../../../shared/staff-training/round-types.ts';
import {
  type ReasonKey,
  reasonTone,
  type VerdictRef,
} from '../../../shared/staff-training/rule.ts';
import { holdVerbs } from '../machine/access-view.ts';
import type { ScanOutcome, ScanState } from '../machine/types.ts';
import { logPracticeCode } from '../practice/log.ts';
import type { PracticeStore } from '../practice/store.ts';
import type { CallAnswer, PracticeEvent } from '../practice/types.ts';
import { approvalAnswerBetween, approvalExits, approvalHeld, pinSent } from './approval.ts';
import { takeApprover } from './approver.ts';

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

/** Your call: the real button tapped on the real verdict. Let in sends the draft (`applying`); anything else that clears it is "not let in". */
export function answerBetween(prev: ScanState, next: ScanState): CallAnswer | null {
  if (prev.loop.s !== 'verdict') return null;
  if (next.loop.s === 'applying') return 'let_in';
  if (next.loop.s === 'checking' || next.loop.s === 'verdict') return null;
  return 'not_let_in';
}

type Interrupt = Extract<PracticeEvent, { type: 'interrupt' }>['reason'];

/** What ends a run for good: Switch staff, Sign in, a closed or paused session, a real approval request (spec §3.2). */
export function interruptBetween(prev: ScanState, next: ScanState): Interrupt | null {
  if (prev.block !== next.block) {
    if (next.block === 'staff') return 'switch_staff';
    if (next.block === 'signed_out') return 'sign_in';
    if (next.block) return 'session_ended';
  }
  if (prev.loop.s !== 'paused' && next.loop.s === 'paused')
    return next.loop.reason === 'hidden' ? 'left_screen' : 'session_ended';
  if (
    prev.loop.s !== 'verdict' &&
    next.loop.s === 'verdict' &&
    next.loop.outcome.reason === 'needs_approval'
  )
    return 'approval_request';
  return null;
}

/** Feeds the practice machine from the scanner's state; the screens hold no round logic. */
export function usePracticeBridge(
  store: PracticeStore,
  s: ScanState,
  now: () => number,
  staffId?: string,
  enabled = true,
  onCall?: (letInOffered: boolean) => void,
  isCasey: (code: string) => boolean = () => false,
  onBusy?: (on: boolean) => void,
  prime?: (code: string) => Promise<void>,
) {
  const prev = useRef(s);
  const staff = useRef(staffId);
  // The call is answered only by the verdict the Your call step scanned: Riley's not-yet-valid pass.
  const callShown = useRef(false);
  // The read being checked, and whether the PIN that went out for it was the trainee's own.
  const lastCode = useRef('');
  const own = useRef(true);
  useEffect(() => {
    if (!enabled || staff.current === staffId) return;
    staff.current = staffId;
    store.dispatch({ type: 'interrupt', reason: 'switch_staff' });
  }, [staffId, store, enabled]);
  useEffect(() => {
    const before = prev.current;
    prev.current = s;
    if (!enabled || before === s) return;
    const t = now();
    const def = store.getSnapshot().step;
    const approval = def?.round === 'approval';
    if (before.loop.s !== 'checking' && s.loop.s === 'checking') {
      const read = codeOf(s);
      lastCode.current = read;
      // The kit is digested; the read joins it before the scan is counted.
      if (prime)
        void prime(read)
          .catch((e: unknown) =>
            logPracticeCode('scan.practice_prime_failed', {
              error: e instanceof Error ? e.name : 'unknown',
            }),
          )
          .then(() => store.scanned(read));
      else store.scanned(read);
    }
    if (!pinSent(before) && pinSent(s)) {
      const by = takeApprover();
      own.current = by !== null && by.by !== undefined && by.by === staff.current;
    }
    if (before.loop.s !== 'verdict' && s.loop.s === 'verdict') {
      store.verdictShown(codeOf(s), verdictOf(s.loop.outcome));
      // A PIN's answer is the same hold coming back: it keeps the call it belongs to.
      if (!pinSent(before)) {
        callShown.current =
          def?.kind === 'call' &&
          s.loop.outcome.reason === (approval ? 'needs_approval' : 'not_yet_valid');
        if (callShown.current && !approval)
          onCall?.(holdVerbs(s.loop.outcome).some((v) => v.kind === 'letIn'));
      }
    }
    const answer = approval
      ? approvalAnswerBetween(before, s, own.current)
      : answerBetween(before, s);
    if (answer && callShown.current) {
      callShown.current = false;
      store.dispatch({ type: 'answer', answer, now: t });
    }
    const exits = [
      ...exitsBetween(before, s, t),
      ...(approval
        ? approvalExits(before, s, {
            own: own.current,
            code: codeOf(before) || lastCode.current,
            isCasey,
          })
        : []),
    ];
    const at = store.getSnapshot().step?.id;
    for (const exit of exits) {
      store.dispatch({ type: 'exit', exit, now: t });
      // One scanner event ends one approval step: its other exits are not the next step's.
      if (approval && store.getSnapshot().step?.id !== at) break;
    }
    const cut = interruptBetween(before, s);
    // The trainee's own held verdict is the exercise; any other approval request ends the run.
    const ask = approval
      ? isCasey(codeOf(s))
      : store.getSnapshot().step?.actions.includes('manager_pin');
    if (cut && !(cut === 'approval_request' && ask))
      store.dispatch({ type: 'interrupt', reason: cut });
    const holding = (x: ScanState) =>
      Boolean(x.overlay === 'lookup' || x.block || (approval && approvalHeld(x)));
    const busy = holding(s);
    if (busy !== holding(before)) {
      if (onBusy) onBusy(busy);
      else store.dispatch({ type: 'busy', on: busy, now: t });
    }
  }, [s, store, now, enabled, onCall, isCasey, onBusy, prime]);
}
