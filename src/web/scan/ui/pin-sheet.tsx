import { lazy, Suspense, useEffect, useState } from 'react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_HELP_COPY as HELP } from '../../../shared/copy/scan-help.ts';
import { requestStepUp } from '../../lib/step-up.ts';
import { Avatar, roleLabel } from '../result/approval-parts.tsx';
import {
  PinPad,
  type PinSheetApprovers,
  type PinSheetProps,
  type StaffPinSheetProps,
} from './pin-pad.tsx';
import { Tray } from './tray.tsx';
import './pin-sheet.css';

/** An admin has no PIN: the step-up sheet loads on demand. */
const StepUpDialog = lazy(() =>
  import('../../ui/step-up-dialog.tsx').then((m) => ({ default: m.StepUpDialog })),
);

/** `Approve as`: who the device is bound to may approve in their name, no PIN. */
function ApproveAs({
  approvers,
  onUsePin,
}: {
  approvers: PinSheetApprovers;
  onUsePin: () => void;
}) {
  return (
    <Tray label={HELP.pin.approveAs} onClose={approvers.onCancel} testId="scan-approve-as">
      <fieldset className="scan-tray-body scan-pin" aria-label={HELP.pin.approveAs}>
        <p className="scan-pin-title">{HELP.pin.approveAs}</p>
        <div className="scan-pin-list">
          {approvers.rows.map((r) => (
            <button
              key={r.id}
              type="button"
              className="scan-pin-pick"
              onClick={() => approvers.onPick(r.id)}
            >
              <Avatar name={r.label} />
              <span>
                <span className="scan-pin-name">{r.label}</span>
                <span className="scan-pin-role">{roleLabel(r.role)}</span>
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <button type="button" className="scan-tray-btn" onClick={onUsePin}>
        {HELP.requester.usePin}
      </button>
      <button type="button" className="scan-tray-btn" onClick={approvers.onCancel}>
        {SCAN_COPY.actions.cancel}
      </button>
    </Tray>
  );
}

/** The one PIN sheet: title, dots, Keypad, a line, wrong PIN and lockout. */
export function PinSheet(props: StaffPinSheetProps) {
  const [usePin, setUsePin] = useState(false);
  if (props.principal === 'admin') return <AdminStepUp {...props} />;
  const { approvers } = props;
  if (approvers && !usePin)
    return (
      <ApproveAs
        approvers={approvers}
        onUsePin={() => {
          approvers.onUsePin();
          setUsePin(true);
        }}
      />
    );
  return <PinPad {...props} onBack={approvers ? () => setUsePin(false) : undefined} />;
}

/** An admin has no PIN: opening the sheet asks for the step-up; confirming leaves for Polaris ID. */
function AdminStepUp({ onApprove, onCancel }: PinSheetProps) {
  useEffect(() => {
    requestStepUp(undefined);
  }, []);
  return (
    <Suspense>
      <StepUpDialog size="sheet" onConfirm={() => onApprove(undefined, '')} onDismiss={onCancel} />
    </Suspense>
  );
}

/** The Kiosk and Screen entry: no `Approve as` slot, in the type or at run time. */
export function KioskPinSheet(props: PinSheetProps) {
  return <PinPad {...props} />;
}
