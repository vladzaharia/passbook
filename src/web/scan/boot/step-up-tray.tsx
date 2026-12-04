import { ShieldCheck } from 'lucide-react';
import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import {
  ASSURANCE_LEVEL_LABEL,
  SCAN_BADGE_COPY as COPY,
} from '../../../shared/copy/scan-badges.ts';
import { requestStepUp } from '../../lib/step-up.ts';
import { PinDots } from '../result/approval-parts.tsx';
import { usePinDraft } from '../result/use-pin-draft.ts';
import { fill } from '../ui/copy.ts';
import { Keypad } from '../ui/keypad.tsx';
import { Tray } from '../ui/tray.tsx';
import { BadgeNote, ListenPulse } from './badge-parts.tsx';
import type { BadgeStepUp } from './use-badge-step-up.ts';
import '../result/approval-tray.css';
import '../result/override.css';
import './badge-sign-in.css';

const LENGTH = 6;
const IDLE_MS = 30_000;

/**
 * "Needs High. Enter your badge PIN." over the sign-in's keypad. Without a badge in the session
 * the badge comes first. The top level is Polaris ID alone, through the shared sheet.
 */
export function StepUpTray({ s, needs }: { s: BadgeStepUp; needs: AssuranceLevel }) {
  const title = fill(COPY.needsLevel, { level: ASSURANCE_LEVEL_LABEL[needs] });
  if (needs === 'top')
    return (
      <Tray label={COPY.needsTop} onClose={s.close} testId="scan-step-up-top">
        <div className="scan-tray-body">
          <p className="scan-ovr-title">{COPY.needsTop}</p>
        </div>
        <div className="grid gap-2 pt-3">
          <button
            type="button"
            className="scan-tray-btn"
            data-variant="filled"
            onClick={() => {
              s.close();
              requestStepUp();
            }}
          >
            <ShieldCheck aria-hidden size={20} />
            {COPY.stepUp}
          </button>
          <button type="button" className="scan-tray-btn" onClick={s.close}>
            {SCAN_COPY.actions.cancel}
          </button>
        </div>
      </Tray>
    );
  if (s.view === 'listen')
    return (
      <Tray label={COPY.showBadge} onClose={s.close} testId="scan-step-up-listen">
        <div className="scan-tray-body">
          <p className="scan-ovr-title">{title}</p>
          <ListenPulse checking={s.checking} />
          <p className="scan-ovr-show">{COPY.showBadge}</p>
          <BadgeNote line={s.line} />
        </div>
        <button type="button" className="scan-tray-btn" onClick={s.close}>
          {SCAN_COPY.actions.cancel}
        </button>
      </Tray>
    );
  return <StepUpPin s={s} title={title} />;
}

function StepUpPin({ s, title }: { s: BadgeStepUp; title: string }) {
  const busy = s.checking;
  const pin = usePinDraft({ length: LENGTH, idleMs: IDLE_MS, disabled: busy, onFull: s.submitPin });
  return (
    <Tray label={title} onClose={s.close} height={600} testId="scan-step-up-pin">
      <fieldset className="scan-tray-body scan-pin" aria-label={title} data-secret-input>
        <p className="scan-ovr-title">{title}</p>
        <PinDots
          count={busy ? LENGTH : pin.count}
          length={LENGTH}
          shake={s.shake}
          invalid={s.shake > 0 && !busy}
        />
        <Keypad disabled={busy} onDigit={pin.push} onDelete={pin.pop} />
        <BadgeNote line={s.line} />
      </fieldset>
      <button type="button" className="scan-tray-btn" disabled={busy} onClick={s.close}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}
