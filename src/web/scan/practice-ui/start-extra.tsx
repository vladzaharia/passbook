import { GraduationCap, ShieldUser } from 'lucide-react';
import { COACH_COPY, ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import type { PracticeSnapshot } from '../practice/store.ts';
import { fill } from '../ui/copy.ts';
import './practice-sheets.css';

/** The Start card's practice row: the offer, Continue practice, or the Live guard line. */
export function StartExtra({
  snap,
  ready,
  label = COACH_COPY.round,
  className = 'scan-practice-row',
  onOffer,
  onContinue,
  approval,
}: {
  snap: PracticeSnapshot;
  /** The kit is served; until then there is nothing to practise on, so no offer. */
  ready: boolean;
  label?: string;
  className?: string;
  onOffer: () => void;
  onContinue: () => void;
  /** Approval practice, for a manager (or desk where Desk approves): the first-time offer. Replay lives in the menu. */
  approval?: { onOffer: () => void } | undefined;
}) {
  if (!snap.available)
    return (
      <p className="scan-card-line" data-testid="practice-guard">
        {COACH_COPY.needsTestScanner}
      </p>
    );
  if (!ready) return null;
  const at = snap.continueAt;
  const row = (
    <button
      type="button"
      className={className}
      data-testid={at ? 'practice-continue' : 'practice-offer'}
      onClick={at ? onContinue : onOffer}
    >
      <GraduationCap aria-hidden size={20} />
      <span>
        {at
          ? `${COACH_COPY.continuePractice} · ${fill(COACH_COPY.stepOf, { n: String(at.stepNumber), total: String(at.stepCount) })}`
          : label}
      </span>
    </button>
  );
  if (!approval) return row;
  return (
    <>
      {row}
      <button
        type="button"
        className="scan-practice-row"
        data-testid="approval-offer"
        onClick={approval.onOffer}
      >
        <ShieldUser aria-hidden size={20} />
        <span>{ROUND_COPY.approval.name}</span>
      </button>
    </>
  );
}
