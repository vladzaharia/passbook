import { RectangleEllipsis } from 'lucide-react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { Button } from '../../ui/button.tsx';
import { AskHelp } from '../help/ask-help.tsx';
import type { RequesterHelp } from '../help/requester.ts';
import type { PinNote } from '../machine/types.ts';
import { ApprovalSheet } from './approval-sheet.tsx';

/** The console's approval region: Manager PIN, Ask a manager, and the PIN sheet. */
export function DeskApproval({
  desk,
  action,
  pin,
  setPin,
}: {
  desk: {
    managers: { id: string; name: string }[];
    code?: boolean | undefined;
    approvals?: 'managers' | 'desk' | undefined;
    note?: PinNote | undefined;
    onApprove: (staffId: string | undefined, pin: string) => void;
    help?: RequesterHelp | undefined;
  };
  action: string | undefined;
  pin: boolean;
  setPin: (open: boolean) => void;
}) {
  if (pin)
    return (
      <ApprovalSheet
        managers={desk.managers}
        code={desk.code ?? false}
        desk={desk.approvals === 'desk'}
        action={action}
        note={desk.note}
        onApprove={desk.onApprove}
        onCancel={() => setPin(false)}
      />
    );
  return (
    <>
      <Button data-testid="scan-manager-pin" onClick={() => setPin(true)}>
        <RectangleEllipsis aria-hidden size={18} />
        {desk.code ? SCAN_COPY.managerCode.action : SCAN_COPY.actions.managerPin}
      </Button>
      {desk.help ? <AskHelp help={desk.help} onPin={() => setPin(true)} /> : null}
    </>
  );
}
