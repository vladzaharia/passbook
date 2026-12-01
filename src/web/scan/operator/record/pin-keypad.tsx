import { SCAN_COPY } from '../../../../shared/copy/scan.ts';
import { Button } from '../../../ui/button.tsx';
import { CODE_LENGTH } from '../../../ui/code-field.tsx';
import { ManagerList, ManagerRow, PinDots } from '../../result/approval-parts.tsx';
import { useApprovalPin } from '../../result/use-approval-pin.ts';
import { Keypad } from '../../ui/keypad.tsx';
import type { PinDesk } from './pin-dialog.tsx';

/**
 * The PIN on a touch console: dots and the in-app keypad, so the on-screen keyboard never shows.
 * Six digits send themselves; they live only in `usePinDraft`. A refusal clears them.
 */
export function PinKeypad({ desk, onCancel }: { desk: PinDesk; onCancel: () => void }) {
  const { managers, code, note, approvals, onApprove } = desk;
  const a = useApprovalPin({
    managers,
    code,
    desk: approvals === 'desk',
    note,
    busy: false,
    onApprove,
  });
  const { setStaffId, setChoosing, choosing, staffId, manager, pin, full, idle, shakes } = a;
  const { line, status, title, digit } = a;
  return (
    <div className="op-pin-pad" data-testid="op-pin-pad">
      {code ? <p className="op-pin-title">{title}</p> : null}
      {choosing ? (
        <ManagerList
          managers={managers}
          value={staffId}
          onPick={(id) => {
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
          <p className="op-pin-line" role="alert" data-invalid={line ? '' : undefined}>
            {line ?? ''}
          </p>
        </>
      )}
      <p className="scan-sr" role="status" aria-live="polite">
        {status}
      </p>
      <Button type="button" size="lg" variant="outline" onClick={onCancel}>
        {SCAN_COPY.actions.cancel}
      </Button>
    </div>
  );
}
