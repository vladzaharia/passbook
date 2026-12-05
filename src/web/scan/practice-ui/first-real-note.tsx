import { X } from 'lucide-react';
import { RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { reasonTone } from '../../../shared/staff-training/rule.ts';
import { COACH_EXTRA_COPY, REASON_NOTES } from './copy.ts';
import { Pictogram } from './pictogram.tsx';
import './practice-sheets.css';

const RULE_OF = { yellow: 'decide', red: 'no', grey: 'hold' } as const;
const ICON_OF = { yellow: 'verdict-decide', red: 'verdict-no', grey: 'verdict-hold' } as const;

/** The first real yellow, red or grey a person meets: the rule in one line, once per reason. */
export function FirstRealNote({ reason, onDismiss }: { reason: string; onDismiss: () => void }) {
  const tone = reasonTone(reason as Parameters<typeof reasonTone>[0]);
  const note = REASON_NOTES[reason];
  return (
    <div className="scan-coach scan-coach-note" role="status" data-testid="first-real-note">
      <p className="scan-coach-line">
        <Pictogram name={note?.icon ?? ICON_OF[tone]} size={22} />
        <span>{note?.line ?? RULE_COPY[RULE_OF[tone]].action}</span>
        <button
          type="button"
          className="scan-coach-menu"
          aria-label={COACH_EXTRA_COPY.dismiss}
          onClick={onDismiss}
        >
          <X aria-hidden size={18} />
        </button>
      </p>
    </div>
  );
}
