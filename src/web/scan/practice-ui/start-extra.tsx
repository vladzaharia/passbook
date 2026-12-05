import { GraduationCap, ShieldUser } from 'lucide-react';
import { COACH_COPY, ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import type { PracticeSnapshot } from '../practice/store.ts';
import { fill } from '../ui/copy.ts';
import './practice-sheets.css';

/** The Start card's practice row: the offer, Continue practice, or the Live guard line. */
export function StartExtra({
  snap,
  ready,
  onOffer,
  onContinue,
  approval,
}: {
  snap: PracticeSnapshot;
  /** The kit is served; until then there is nothing to practise on, so no offer. */
  ready: boolean;
  onOffer: () => void;
  onContinue: () => void;
  /** Approval practice, for a manager (or desk where Desk approves): the offer, or Replay once practised. */
  approval?: { practised: boolean; onOffer: () => void } | undefined;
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
      className="scan-practice-row"
      data-testid={at ? 'practice-continue' : 'practice-offer'}
      onClick={at ? onContinue : onOffer}
    >
      <GraduationCap aria-hidden size={20} />
      <span>
        {at
          ? `${COACH_COPY.continuePractice} · ${fill(COACH_COPY.stepOf, { n: String(at.stepNumber), total: String(at.stepCount) })}`
          : COACH_COPY.round}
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
        <span>
          {ROUND_COPY.approval.name}
          {approval.practised ? ` · ${COACH_COPY.replay}` : ''}
        </span>
      </button>
    </>
  );
}
