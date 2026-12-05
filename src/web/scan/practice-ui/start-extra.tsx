import { GraduationCap } from 'lucide-react';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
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
}: {
  snap: PracticeSnapshot;
  /** The kit is served; until then there is nothing to practise on, so no offer. */
  ready: boolean;
  label?: string;
  className?: string;
  onOffer: () => void;
  onContinue: () => void;
}) {
  if (!snap.available)
    return (
      <p className="scan-card-line" data-testid="practice-guard">
        {COACH_COPY.needsTestScanner}
      </p>
    );
  if (!ready) return null;
  const at = snap.continueAt;
  return (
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
}
