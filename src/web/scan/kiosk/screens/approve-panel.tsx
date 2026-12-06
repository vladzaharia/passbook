import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { formatTime } from '../../../lib/format.ts';
import { Avatar } from '../../result/approval-parts.tsx';
import { BadgeIn } from '../../staff-sheet/badge-in.tsx';
import { BADGE_IN_COPY } from '../../staff-sheet/badge-in-copy.ts';
import { SheetButton, SheetFrame, SheetNote } from '../../staff-sheet/sheet-frame.tsx';
import { useIdleClose } from '../../staff-sheet/use-idle-close.ts';
import { STALE_CODE } from '../reduce-approve.ts';
import { staffErrorText } from '../staff-errors.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import type { Dispatch } from './kiosk-chrome.tsx';
import '../../staff-sheet/badge-in.css';

const A = KIOSK_COPY.approve;
type Approve = Extract<KioskScreen, { s: 'approve' }>;
const IDS = {
  back: 'kiosk-approve-back',
  cancel: 'kiosk-approve-cancel',
  device: 'kiosk-approve-device',
  done: 'kiosk-approve-done',
};

/**
 * A badge read at the desk screen: the manager's name and the guest, then Admit anyway. When the
 * badge asked for a PIN, the pad comes first and nothing about who or what shows until it answers.
 * The sheet closes on use, on Cancel and after 20 s; nothing staff stays behind.
 */
export function ApprovePanel({
  state,
  screen,
  dispatch,
}: {
  state: KioskState;
  screen: Approve;
  dispatch: Dispatch;
}) {
  const done = () => dispatch({ type: 'done' });
  useIdleClose(done);
  const { approval } = screen;
  const stale = screen.error === STALE_CODE;
  const line = screen.error ? (stale ? A.stale : staffErrorText(screen.error)) : null;
  if (approval.needsPin)
    return (
      <BadgeIn
        testId="kiosk-approve-pin"
        ids={IDS}
        purpose="approve"
        phase="pin"
        challenge={{ id: approval.grant, expiresAt: approval.expiresAt }}
        allowStaffPin={false}
        ways={{ camera: false, hid: false, nfc: false }}
        busy={screen.busy}
        error={line}
        shake={screen.refusals}
        onPin={(pin) => dispatch({ type: 'approvePin', pin })}
        onCancel={done}
        now={() => state.now}
        cancelLabel={A.cancel}
      />
    );
  const guest = approval.guest;
  const tz = state.config?.timeZone ?? 'America/Los_Angeles';
  return (
    <SheetFrame
      testId="kiosk-approve"
      backTestId={IDS.back}
      title={approval.staff?.name ?? ''}
      aside={approval.staff ? <Avatar name={approval.staff.name} /> : null}
      onBack={done}
      backLabel={KIOSK_COPY.walkIn.back}
    >
      <div className="ssheet-pad badge-in">
        {guest ? (
          <div className="badge-in-guest" data-testid="kiosk-approve-guest">
            <p className="badge-in-eyebrow">{BADGE_IN_COPY.thisGuest}</p>
            <p className="badge-in-name">{guest.name}</p>
            <p className="badge-in-sub">{guest.passType}</p>
            <p className="badge-in-sub">
              {A.reason[guest.reason]}
              {guest.at ? ` · ${A.at.replace('{time}', formatTime(guest.at, tz))}` : ''}
            </p>
          </div>
        ) : null}
        <div className="ssheet-notes">{line ? <SheetNote>{line}</SheetNote> : null}</div>
        <SheetButton
          onClick={() => dispatch({ type: 'approveAdmit' })}
          disabled={screen.busy || stale || !guest}
          testId="kiosk-approve-admit"
        >
          {A.admit}
        </SheetButton>
        <SheetButton tone="quiet" onClick={done} testId={IDS.cancel}>
          {A.cancel}
        </SheetButton>
      </div>
    </SheetFrame>
  );
}
