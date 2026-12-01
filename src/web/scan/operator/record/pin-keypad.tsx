import { useEffect, useState } from 'react';
import { SCAN_COPY } from '../../../../shared/copy/scan.ts';
import { Button } from '../../../ui/button.tsx';
import { CODE_LENGTH } from '../../../ui/code-field.tsx';
import { pinSpent } from '../../machine/fail.ts';
import { ManagerList, ManagerRow, PinDots } from '../../result/approval-parts.tsx';
import { noteLine } from '../../result/approval-sheet.tsx';
import { usePinDraft } from '../../result/use-pin-draft.ts';
import { Keypad } from '../../ui/keypad.tsx';
import type { PinDesk } from './pin-dialog.tsx';

/** A keyed PIN is dropped after this long with no key. */
const IDLE_MS = 30_000;

/**
 * The PIN on a touch console: dots and the in-app keypad, so the on-screen keyboard never shows.
 * Six digits send themselves; they live only in `usePinDraft`. A refusal clears them.
 */
export function PinKeypad({ desk, onCancel }: { desk: PinDesk; onCancel: () => void }) {
  const { managers, code, note } = desk;
  const [staffId, setStaffId] = useState<string | undefined>(
    managers.length === 1 ? managers[0]?.id : undefined,
  );
  const [choosing, setChoosing] = useState(!code && managers.length > 1);
  const [sent, setSent] = useState(false);
  const [shakes, setShakes] = useState(0);
  const manager = managers.find((m) => m.id === staffId);
  const locked = pinSpent(note);
  const idle = sent || locked || choosing || (!code && !manager);
  const pin = usePinDraft({
    length: CODE_LENGTH,
    idleMs: IDLE_MS,
    disabled: idle,
    onFull: (digits) => {
      setSent(true);
      desk.onApprove(code ? undefined : staffId, digits);
    },
  });
  // A refused PIN is already gone: the dots shake and the keys are free again.
  useEffect(() => {
    if (!note) return;
    setSent(false);
    setShakes((n) => n + 1);
  }, [note]);
  const line = noteLine(note, code);
  return (
    <div className="op-pin-pad" data-testid="op-pin-pad">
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
              disabled={sent}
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
            count={sent ? CODE_LENGTH : pin.count}
            length={CODE_LENGTH}
            shake={shakes}
            invalid={line !== undefined}
          />
          <Keypad disabled={idle} onDigit={pin.push} onDelete={pin.pop} />
          <p className="op-pin-line" role="alert" data-invalid={line ? '' : undefined}>
            {line ?? ''}
          </p>
        </>
      )}
      <Button type="button" size="lg" variant="outline" onClick={onCancel}>
        {SCAN_COPY.actions.cancel}
      </Button>
    </div>
  );
}
