import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { useScanMachine } from '../../machine/use-scan-machine.ts';
import { PinDialog } from '../record/pin-dialog.tsx';

/**
 * The server asked for the signed-in person's PIN before another device's scan is undone: the
 * PIN is sent with the undo and counts for this one action. Cancel leaves the session alone.
 */
export function UndoPin({ session }: { session: ScanSession }) {
  const { state, dispatch } = useScanMachine();
  const ask = state.undo?.pin;
  const staff = session.staff;
  if (!ask || !state.undo || !staff) return null;
  const scanId = state.undo.scanId;
  return (
    <PinDialog
      open
      onOpenChange={(open) => {
        if (!open) dispatch({ type: 'undo.cancel' });
      }}
      name={staff.name}
      desk={{
        managers: [{ id: staff.id, name: staff.name }],
        code: false,
        approvals: 'managers',
        note: ask.note,
        onApprove: (staffId, pin) =>
          dispatch({ type: 'undo', scanId, approval: { ...(staffId ? { staffId } : {}), pin } }),
      }}
    />
  );
}
