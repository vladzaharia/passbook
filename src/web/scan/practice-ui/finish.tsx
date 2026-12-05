import { COACH_COPY, RULE_COPY, RULE_READ_LINE } from '../../../shared/copy/scan-practice.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { Buddy } from '../../ui/art/buddy.tsx';
import { Button } from '../../ui/button.tsx';
import { SheetFrame } from '../ui/sheet-frame.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import { DESK_COPY } from './desk-copy.ts';
import { Pictogram } from './pictogram.tsx';
import './practice-sheets.css';

/** The end of the round: the rule once more, then Start scanning. */
export function Finish({
  round = 'scanner',
  onDone,
  onOneMore,
}: {
  round?: 'scanner' | 'desk';
  onDone: () => void;
  /** The Scanner round offers One more; the other rounds end here. */
  onOneMore?: (() => void) | undefined;
}) {
  return round === 'desk' ? (
    <DeskFinish onDone={onDone} />
  ) : (
    <ScannerFinish onDone={onDone} onOneMore={onOneMore} />
  );
}

function ScannerFinish({
  onDone,
  onOneMore,
}: {
  onDone: () => void;
  onOneMore?: (() => void) | undefined;
}) {
  const phone = useMediaQuery(PHONE);
  return (
    <SheetFrame
      label={COACH_COPY.done}
      onClose={onDone}
      header={phone ? <h2 className="scan-practice-title">{COACH_COPY.done}</h2> : null}
      footer={
        <Button size="lg" className="w-full" data-testid="practice-finish" onClick={onDone}>
          {COACH_COPY.startScanning}
        </Button>
      }
    >
      <div className="scan-practice-card">
        <Buddy scene="scan" size="xl-scan" mood="happy" still />
        <p className="scan-practice-sub">{COACH_COPY.pocketCard}</p>
        <p className="scan-practice-sub">{RULE_READ_LINE}</p>
        <ul className="scan-practice-rule">
          {RULE.map((r) => (
            <li key={r.id} data-tone={r.tone}>
              <Pictogram name={r.icon} size={20} />
              <b>{RULE_COPY[r.id].heading}</b>
              <span>{RULE_COPY[r.id].action}</span>
            </li>
          ))}
        </ul>
        {onOneMore ? (
          <button
            type="button"
            className="scan-practice-row"
            data-testid="practice-one-more"
            onClick={onOneMore}
          >
            {COACH_EXTRA_COPY.oneMore}: {COACH_EXTRA_COPY.oneMoreTopic} ·{' '}
            {COACH_EXTRA_COPY.oneMoreTime}
          </button>
        ) : null}
      </div>
    </SheetFrame>
  );
}

/** The Desk round ends on the Console: no rule list, one way out. */
function DeskFinish({ onDone }: { onDone: () => void }) {
  return (
    <SheetFrame
      label={COACH_COPY.done}
      onClose={onDone}
      header={null}
      footer={
        <Button size="lg" className="w-full" data-testid="practice-finish" onClick={onDone}>
          {DESK_COPY.done}
        </Button>
      }
    >
      <div className="scan-practice-card">
        <Buddy scene="scan" size="xl-scan" mood="happy" still />
      </div>
    </SheetFrame>
  );
}
