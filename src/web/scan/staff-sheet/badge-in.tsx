import { IdCard } from 'lucide-react';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { BADGE_IN_COPY } from '../../../shared/copy/staff-sheet.ts';
import { PinDots } from '../result/approval-parts.tsx';
import { usePinDraft } from '../result/use-pin-draft.ts';
import { Keypad } from '../ui/keypad.tsx';
import { STAFF_SHEET_IDLE_MS } from './idle.ts';
import { SHEET_IDS, SheetButton, SheetFrame, type SheetIds, SheetNote } from './sheet-frame.tsx';
import '../result/approval-tray.css';
import './badge-in.css';

const LENGTH = 6;

export interface BadgeInProps {
  testId: string;
  /** What the read will authorise; picks the title only. */
  purpose: 'menu' | 'approve' | 'unpair' | 'sheet';
  /** read: waiting for a badge (or the staff PIN, when allowed); pin: a challenge is out. */
  phase: 'read' | 'pin';
  challenge: { id: string; expiresAt: number } | null;
  /** The staff PIN on the pad: for 'menu' and 'sheet' only; never for 'approve'. */
  allowStaffPin: boolean;
  /** Which ways are live on this device: camera QR, HID, Web NFC. */
  ways: { camera: boolean; hid: boolean; nfc: boolean };
  busy: boolean;
  /** One line from the copy; never a reason code. */
  error: string | null;
  onPin: (pin: string) => void;
  onCancel: () => void;
  /** Injected clock: a challenge past its time is a stale one. */
  now: () => number;
  /** Too many wrong PINs, or sign-in off: the keys stop. */
  locked?: boolean;
  /** Counts refusals: each one restarts the dots' shake. */
  shake?: number;
  ids?: SheetIds;
  cancelLabel?: string;
  backLabel?: string;
}

const TITLES: Record<BadgeInProps['purpose'], string> = {
  menu: KIOSK_COPY.staff.staff,
  sheet: KIOSK_COPY.staff.staff,
  unpair: KIOSK_COPY.staff.unpairTitle,
  approve: KIOSK_COPY.staff.badgePinTitle,
};

/**
 * Staff sign-in by badge first, the PIN second. Reads never enter here: the device's input feeds the
 * reducer. A badge that asked for its PIN, and the approval sheet, show only the pad under "Your PIN".
 */
export function BadgeIn({
  testId,
  purpose,
  phase,
  challenge,
  allowStaffPin,
  ways,
  busy,
  error,
  onPin,
  onCancel,
  now,
  locked = false,
  shake = 0,
  ids = SHEET_IDS,
  cancelLabel = KIOSK_COPY.staff.cancel,
  backLabel = KIOSK_COPY.walkIn.back,
}: BadgeInProps) {
  const stale = challenge !== null && now() >= challenge.expiresAt;
  const asking = phase === 'pin';
  const padOn = asking || (allowStaffPin && purpose !== 'approve');
  const badgeOn = !asking && (ways.camera || ways.hid || ways.nfc);
  const off = busy || locked || stale;
  const pin = usePinDraft({
    length: LENGTH,
    idleMs: STAFF_SHEET_IDLE_MS,
    disabled: off,
    onFull: onPin,
  });
  const title = asking ? KIOSK_COPY.staff.badgePinTitle : TITLES[purpose];
  const line = stale ? BADGE_IN_COPY.approve.stale : error;
  return (
    <SheetFrame
      testId={testId}
      backTestId={ids.back}
      title={title}
      onBack={purpose === 'approve' ? undefined : onCancel}
      backLabel={backLabel}
    >
      <div className="ssheet-pad badge-in" data-locked={locked ? '' : undefined}>
        {badgeOn ? (
          <p className="badge-in-row" data-testid={`${testId}-badge`}>
            <IdCard aria-hidden />
            <span>{BADGE_IN_COPY.tapOrShow}</span>
          </p>
        ) : null}
        {badgeOn && padOn ? (
          <p className="badge-in-or" aria-hidden>
            <span>{BADGE_IN_COPY.orPin}</span>
          </p>
        ) : null}
        {padOn ? (
          <>
            <PinDots
              count={busy ? LENGTH : pin.count}
              length={LENGTH}
              shake={shake}
              invalid={line !== null && !locked}
              off={locked}
            />
            <div className="ssheet-notes">{line ? <SheetNote>{line}</SheetNote> : null}</div>
            <fieldset className="ssheet-keys" aria-label={title}>
              <Keypad disabled={off} onDigit={pin.push} onDelete={pin.pop} />
            </fieldset>
          </>
        ) : line ? (
          <div className="ssheet-notes">
            <SheetNote>{line}</SheetNote>
          </div>
        ) : null}
        <SheetButton
          tone="quiet"
          onClick={onCancel}
          disabled={purpose === 'approve' && busy}
          testId={ids.cancel}
        >
          {cancelLabel}
        </SheetButton>
      </div>
    </SheetFrame>
  );
}
