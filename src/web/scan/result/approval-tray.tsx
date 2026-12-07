import { TriangleAlert } from 'lucide-react';
import { BRAND as GREENLIGHT } from '@/generated/brand-marks/greenlight.ts';
import { SCAN_COPY, scanLine } from '../../../shared/copy/scan.ts';
import { SCAN_TRAY_COPY as COPY } from '../../../shared/copy/scan-tray.ts';
import { BrandMark } from '../../ui/brand-mark.tsx';
import { CODE_LENGTH } from '../../ui/code-field.tsx';
import type { PinNote } from '../machine/fail.ts';
import { Keypad } from '../ui/keypad.tsx';
import { Tray } from '../ui/tray.tsx';
import { type Approver, ManagerList, ManagerRow, PinDots } from './approval-parts.tsx';
import { useApprovalPin } from './use-approval-pin.ts';
import './approval-tray.css';

export interface ApprovalTrayProps {
  /** What the PIN approves: "Redeem 1 Free coffee". */
  action?: string | undefined;
  /** Whose pass it is: "Anna Popescu · Coffee card". The card behind is only a band. */
  who?: string | undefined;
  managers: Approver[];
  /** Staff sign-in is off: six digits alone find the manager. */
  code: boolean;
  /** Desk staff may approve too. */
  desk: boolean;
  /** The last PIN was refused: the tries left, or locked. */
  note?: PinNote | undefined;
  /** The PIN is with the server. */
  busy: boolean;
  onApprove: (staffId: string | undefined, pin: string) => void;
  onCancel: () => void;
}

/**
 * A Manager's PIN at the door (design 6): who, six dots, a keypad. Six digits send themselves.
 * The digits are never in state, storage, the DOM or a log (`usePinDraft`); only the keys on the
 * screen enter them. The tray reads no keyboard: a reader's burst of digits and Enter is a scan,
 * for the wedge source to take, never six wrong PINs. A refusal clears
 * them and shows the tries left, a lockout shows how long, and nothing is retried here.
 */
export function ApprovalTray({
  action,
  who,
  managers,
  code,
  desk,
  note,
  busy,
  onApprove,
  onCancel,
}: ApprovalTrayProps) {
  const a = useApprovalPin({ managers, code, desk, note, busy, onApprove });
  const { staffId, setStaffId, choosing, setChoosing, manager, pin } = a;
  const { shakes, full, idle, line, status, title, digit } = a;
  return (
    <Tray label={title} onClose={onCancel} height={614} testId="scan-approval-tray">
      <fieldset className="scan-tray-body scan-pin" aria-label={title}>
        <div className="scan-pin-head">
          <span className="scan-pin-tile pb-gl-on" aria-hidden>
            <BrandMark brand={GREENLIGHT} size={28} />
          </span>
          <div>
            <p className="scan-pin-title">{title}</p>
            {who ? <p className="scan-pin-who">{who}</p> : null}
            <p className="scan-pin-sub">
              {scanLine(COPY.pin.approves, { action: action ?? COPY.pin.thisAction })}
            </p>
          </div>
        </div>
        {choosing ? (
          <ManagerList
            managers={managers}
            value={staffId}
            onPick={(id) => {
              // Digits keyed for one manager are never sent under another.
              pin.clear();
              setStaffId(id);
              setChoosing(false);
            }}
          />
        ) : (
          <>
            {!code && manager ? (
              <ManagerRow
                manager={manager}
                disabled={full}
                onChange={
                  managers.length > 1
                    ? () => {
                        pin.clear();
                        setChoosing(true);
                      }
                    : undefined
                }
              />
            ) : null}
            <PinDots
              count={full ? CODE_LENGTH : pin.count}
              length={CODE_LENGTH}
              shake={shakes}
              invalid={line !== undefined}
            />
            <Keypad disabled={idle} onDigit={digit} onDelete={pin.pop} />
            <p className="scan-pin-note" role="alert" data-invalid={line ? '' : undefined}>
              {line ? <TriangleAlert aria-hidden size={18} /> : null}
              {line ?? ''}
            </p>
          </>
        )}
        <p className="scan-sr" role="status" aria-live="polite">
          {status}
        </p>
      </fieldset>
      <button type="button" className="scan-tray-btn" disabled={busy} onClick={onCancel}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}
