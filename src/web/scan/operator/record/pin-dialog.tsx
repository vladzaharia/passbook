import { scanLine } from '../../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import type { PinNote } from '../../machine/types.ts';
import { PinSheet } from '../../ui/pin-sheet.tsx';

const R = OPERATOR_COPY.record.pin;

export interface PinDesk {
  managers: { id: string; name: string }[];
  code: boolean;
  approvals: 'managers' | 'desk';
  note: PinNote | undefined;
  onApprove: (staffId: string | undefined, pin: string) => void;
}

/**
 * A Manager's PIN over the record: who is asking and what was held. The sheet is the scanner's
 * `PinSheet`, so the tries and lockout read the same everywhere.
 */
export function PinDialog({
  open,
  onOpenChange,
  desk,
  name,
  held,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  desk: PinDesk;
  name: string;
  held: string | null;
}) {
  if (!open) return null;
  return (
    <PinSheet
      testId="op-pin"
      managers={desk.managers}
      code={desk.code}
      desk={desk.approvals === 'desk'}
      who={scanLine(R.question, { name })}
      line={held ? `${held}. ${R.approves}` : R.approves}
      note={desk.note}
      onApprove={desk.onApprove}
      onCancel={() => onOpenChange(false)}
    />
  );
}
