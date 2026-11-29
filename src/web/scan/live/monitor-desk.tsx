import { useCallback, useState } from 'react';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { Sheet, SheetContent } from '../../ui/sheet.tsx';
import './monitor-why.css';
import { toast } from '../../ui/toaster.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import type { PinNote } from '../machine/fail.ts';
import { scanId } from '../platform/id.ts';
import { ApprovalSheet } from '../result/approval-sheet.tsx';
import { fill } from '../ui/copy.ts';
import { ACCESS_COPY } from '../ui/copy-access.ts';

/**
 * Let in from a feed row: one tap, the scan the server named. The server decides who may and
 * whether it is still in time; a Manager-only reason asks for a Manager PIN.
 */
export function useLetIn(
  api: ScanApi,
  onDone: (row: ScanLiveRow, overrideId: string | null) => void,
  onUndone: (row: ScanLiveRow) => void,
) {
  const [asking, setAsking] = useState<ScanLiveRow | null>(null);
  const [pinNote, setPinNote] = useState<PinNote | undefined>();
  const send = useCallback(
    async (row: ScanLiveRow, pin?: string) => {
      if (!row.scanId) return;
      try {
        const out = await api.override({
          idempotencyKey: scanId(),
          overrideOf: row.scanId,
          ...(pin ? { approval: { pin } } : {}),
        });
        if (out.kind === 'ok') {
          setAsking(null);
          setPinNote(undefined);
          onDone(row, out.scanId);
          const undoId = out.scanId;
          const name = row.holder ?? 'Guest';
          if (undoId)
            toast.undo(fill(ACCESS_COPY.inside.letInDone, { name }), async () => {
              await api.undo(undoId, { idempotencyKey: scanId() });
              onUndone(row);
            });
        } else if (out.overridable && out.approvals) {
          setAsking(row);
        } else toast.info(SCAN_COPY.actions.askAdmin);
      } catch (error) {
        const info = toFail(error);
        if (pin !== undefined && (info.error === 'pin_invalid' || info.error === 'pin_locked')) {
          setPinNote(
            info.error === 'pin_locked'
              ? { locked: true, ...(info.retryAfterMs ? { retryAfterMs: info.retryAfterMs } : {}) }
              : { triesLeft: info.triesLeft ?? 0 },
          );
          return;
        }
        setAsking(null);
        toast.error(error, 'Could not let in');
      }
    },
    [api, onDone, onUndone],
  );
  const sheet = (
    <Sheet
      open={asking !== null}
      onOpenChange={(next) => {
        if (next) return;
        setAsking(null);
        setPinNote(undefined);
      }}
    >
      <SheetContent title={SCAN_COPY.actions.managerPin} hideTitle>
        <div className="mon-approval">
          <ApprovalSheet
            managers={[]}
            code
            desk={false}
            action={SCAN_COPY.actions.letIn}
            note={pinNote}
            onApprove={(_id, pin) => asking && void send(asking, pin)}
            onCancel={() => {
              setAsking(null);
              setPinNote(undefined);
            }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
  return { letIn: (row: ScanLiveRow) => void send(row), sheet };
}
