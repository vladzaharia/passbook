import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { StepExit } from '../../../shared/staff-training/round-types.ts';
import type { ScanState } from '../machine/types.ts';
import type { CallAnswer } from '../practice/types.ts';

/** A PIN went out from a held needs_approval verdict (`applying` carries the verdict it came from). */
export const pinSent = (s: ScanState): boolean => s.loop.s === 'applying' && Boolean(s.loop.retry);

/** The approved check-in that a sent PIN produced. Never the digits: only the loop's own shape. */
export function approvedBetween(prev: ScanState, next: ScanState): boolean {
  return pinSent(prev) && next.loop.s === 'verdict' && next.loop.outcome.kind === 'ok';
}

/** What the approval round needs to know about the read an event belongs to. */
export interface ApprovalCtx {
  /** The PIN that went out was chosen as the trainee's own staff member. Only that approval counts. */
  own: boolean;
  /** The code the check was for. */
  code: string;
  /** Casey's code in the practice kit. */
  isCasey: (code: string) => boolean;
}

/**
 * The approval Your call answer, from what the scanner did with Casey's held verdict: the trainee's own
 * approved check-in is `let_in`; closing the tray then Done, which clears the hold unchecked, is
 * `not_let_in`. A refused PIN brings the verdict back, and another manager's approval is not the
 * trainee's call: both answer nothing.
 */
export function approvalAnswerBetween(
  prev: ScanState,
  next: ScanState,
  own = true,
): CallAnswer | null {
  if (approvedBetween(prev, next)) return own ? 'let_in' : null;
  if (prev.loop.s !== 'verdict' || prev.loop.outcome.reason !== 'needs_approval') return null;
  if (['verdict', 'checking', 'applying'].includes(next.loop.s)) return null;
  return 'not_let_in';
}

/** Exits the approval round proves on top of the shared ones: an own-PIN approval, and a decision on Casey. */
export function approvalExits(prev: ScanState, next: ScanState, ctx: ApprovalCtx): StepExit[] {
  const out: StepExit[] = [];
  const casey = ctx.isCasey(ctx.code);
  if (approvedBetween(prev, next)) {
    if (!ctx.own) return out;
    out.push('approved');
    if (casey) out.push('decision');
    return out;
  }
  const asked = next.recent[0] !== prev.recent[0] && next.recent[0]?.outcome.kind === 'ok';
  if (casey && (asked || approvalAnswerBetween(prev, next) === 'not_let_in')) out.push('decision');
  return out;
}

/** The PIN tray or Desk PIN dialog is up on a held approval: the coach waits and nothing interrupts. */
export function approvalHeld(s: ScanState): boolean {
  return pinSent(s) || (s.loop.s === 'verdict' && s.loop.outcome.reason === 'needs_approval');
}

/** Who is offered Approval practice: a manager, or desk staff where Desk approves (spec 3.6). */
export function canApprove(session: ScanSession): boolean {
  const role = session.staff?.role;
  return role === 'manager' || (role === 'desk' && session.scanner?.settings.approvals === 'desk');
}
