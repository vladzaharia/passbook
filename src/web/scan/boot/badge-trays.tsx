import { KeyRound, Nfc, UserRound } from 'lucide-react';
import type { RefObject } from 'react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { TAG_EXTRA_COPY } from '../assign/copy.ts';
import type { BadgeStep } from '../input/badge-flow.ts';
import { PinDots } from '../result/approval-parts.tsx';
import { usePinDraft } from '../result/use-pin-draft.ts';
import { Keypad } from '../ui/keypad.tsx';
import { Tray } from '../ui/tray.tsx';
import { BadgeNote, ChallengeBar, ListenPulse } from './badge-parts.tsx';
import type { BadgeLine } from './use-badge-sign-in.ts';
import '../result/approval-tray.css';

const LENGTH = 6;
const IDLE_MS = 30_000;

/**
 * "Show your badge": the readers are live behind the pulse; "Name and PIN" stays one tap away. On an
 * iPhone the app reads NFC one sheet at a time: "Tap to read" opens it.
 */
export function ListenTray({
  step,
  line,
  video,
  nfc,
  onTapToRead,
  onName,
  onClose,
}: {
  step: BadgeStep;
  line: BadgeLine | null;
  video: RefObject<HTMLVideoElement | null>;
  nfc: boolean;
  onTapToRead?: (() => void) | null;
  /** Absent when the staff PIN does not meet the sign-in level. */
  onName?: (() => void) | undefined;
  onClose: () => void;
}) {
  return (
    <Tray label={COPY.showBadge} onClose={onClose} testId="scan-badge-listen">
      <div className="scan-tray-body">
        <ListenPulse checking={step === 'checking'} nfc={nfc} />
        <p className="scan-listen-title">{COPY.showBadge}</p>
        <BadgeNote line={line} />
        {/* The camera decodes from this; the pulse is the only picture. */}
        <video ref={video} className="scan-sr" muted playsInline aria-hidden />
      </div>
      <div className="grid gap-2 pt-3">
        {onTapToRead ? (
          <button
            type="button"
            className="scan-tray-btn"
            data-testid="scan-badge-tap"
            disabled={step === 'checking'}
            onClick={onTapToRead}
          >
            <Nfc aria-hidden size={20} />
            {TAG_EXTRA_COPY.tapToRead}
          </button>
        ) : null}
        {onName ? (
          <button
            type="button"
            className="scan-tray-btn"
            data-testid="scan-badge-name"
            onClick={onName}
          >
            <UserRound aria-hidden size={20} />
            {COPY.namePin}
          </button>
        ) : null}
        <button type="button" className="scan-tray-btn" onClick={onClose}>
          {SCAN_COPY.actions.cancel}
        </button>
      </div>
    </Tray>
  );
}

/**
 * The badge PIN. The digits live only in `usePinDraft`; six send themselves. The group is
 * `data-secret-input`, so a keyboard wedge never reads a PIN typed on a hardware keyboard as a scan.
 */
export function PinTray({
  step,
  until,
  shake,
  line,
  onPin,
  onClose,
}: {
  step: BadgeStep;
  until: number;
  shake: number;
  line: BadgeLine | null;
  onPin: (pin: string) => void;
  onClose: () => void;
}) {
  const busy = step === 'checking';
  const pin = usePinDraft({ length: LENGTH, idleMs: IDLE_MS, disabled: busy, onFull: onPin });
  return (
    <Tray label={COPY.enterPin} onClose={onClose} height={560} testId="scan-badge-pin">
      <ChallengeBar until={until} />
      <fieldset className="scan-tray-body scan-pin" aria-label={COPY.enterPin} data-secret-input>
        <div className="scan-pin-head">
          <span className="scan-pin-tile" aria-hidden>
            <KeyRound size={28} />
          </span>
          <p className="scan-pin-title">{COPY.enterPin}</p>
        </div>
        <PinDots
          count={busy ? LENGTH : pin.count}
          length={LENGTH}
          shake={shake}
          invalid={shake > 0 && !busy}
        />
        <Keypad disabled={busy} onDigit={pin.push} onDelete={pin.pop} />
        <BadgeNote line={line} />
      </fieldset>
      <button type="button" className="scan-tray-btn" disabled={busy} onClick={onClose}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}
