import { Check } from 'lucide-react';
import { COACH_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { Buddy } from '../../ui/art/buddy.tsx';
import { Button } from '../../ui/button.tsx';
import { SheetFrame } from '../ui/sheet-frame.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';

const RULES = ['in', 'decide', 'no', 'hold'] as const;

/** The end of the round: the rule once more, then Start scanning. */
export function Finish({ onDone, onOneMore }: { onDone: () => void; onOneMore: () => void }) {
  return (
    <SheetFrame
      label={COACH_COPY.done}
      onClose={onDone}
      header={<h2 className="scan-practice-title">{COACH_COPY.done}</h2>}
      footer={
        <Button size="lg" className="w-full" data-testid="practice-finish" onClick={onDone}>
          {COACH_COPY.startScanning}
        </Button>
      }
    >
      <div className="scan-practice-card">
        <Buddy scene="scan" size="xl-scan" mood="happy" still />
        <p className="scan-practice-sub">
          <Check aria-hidden size={16} /> {COACH_COPY.pocketCard}
        </p>
        <ul className="scan-practice-rule">
          {RULES.map((r) => (
            <li key={r}>
              <b>{RULE_COPY[r].heading}</b>
              <span>{RULE_COPY[r].action}</span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="scan-practice-row"
          data-testid="practice-one-more"
          onClick={onOneMore}
        >
          {COACH_EXTRA_COPY.oneMore}: {COACH_EXTRA_COPY.oneMoreTopic} ·{' '}
          {COACH_EXTRA_COPY.oneMoreTime}
        </button>
      </div>
    </SheetFrame>
  );
}
