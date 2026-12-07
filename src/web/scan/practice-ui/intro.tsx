import { Camera } from 'lucide-react';
import { BRAND as REHEARSAL } from '../../../generated/brand-marks/rehearsal.ts';
import {
  COACH_COPY,
  OTHER_STEP_COPY,
  ROUND_COPY,
  SCANNER_STEP_COPY,
} from '../../../shared/copy/scan-practice.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { BrandLockup } from '../../ui/brand-mark.tsx';
import { Button } from '../../ui/button.tsx';
import { fill } from '../ui/copy.ts';
import { SheetFrame } from '../ui/sheet-frame.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import './practice-sheets.css';

export interface IntroProps {
  round?: 'scanner' | 'approval' | 'desk';
  stepIds: readonly string[];
  onStart: () => void;
  onClose: () => void;
  onNoPrintout: () => void;
}

/** The offer (§3.2): what the round is, then Start practice. Not now keeps the real Start card. */
export function Intro({ round = 'scanner', stepIds, onStart, onClose, onNoPrintout }: IntroProps) {
  const words = { ...OTHER_STEP_COPY, ...SCANNER_STEP_COPY } as Record<string, { title: string }>;
  const r = ROUND_COPY[round];
  const name = round === 'approval' || round === 'desk' ? r.name : COACH_COPY.round;
  const phone = useMediaQuery(PHONE);
  return (
    <SheetFrame
      label={name}
      onClose={onClose}
      header={phone ? <h2 className="scan-practice-title">{name}</h2> : null}
      footer={
        <div className="scan-practice-foot">
          <Button size="lg" className="w-full" data-testid="practice-start" onClick={onStart}>
            <Camera aria-hidden />
            {COACH_COPY.start}
          </Button>
          <Button size="lg" variant="ghost" className="w-full" onClick={onClose}>
            {COACH_COPY.notNow}
          </Button>
        </div>
      }
    >
      <div className="scan-practice-card">
        <BrandLockup brand={REHEARSAL} size={24} mono className="scan-practice-brand" />
        <p className="scan-practice-sub">
          {fill(COACH_EXTRA_COPY.summary, {
            n: String(stepIds.length),
            unit: r.unit,
            m: String(r.minutes),
          })}
        </p>
        <ol className="scan-practice-steps">
          {stepIds.map((id) => (
            <li key={id}>{words[id]?.title ?? id}</li>
          ))}
        </ol>
        <p className="scan-practice-note">{COACH_EXTRA_COPY.packReady}</p>
        <button type="button" className="scan-coach-link" onClick={onNoPrintout}>
          {COACH_COPY.noPrintout}
        </button>
      </div>
    </SheetFrame>
  );
}
