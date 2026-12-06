import { PinDots } from '../result/approval-parts.tsx';
import { usePinDraft } from '../result/use-pin-draft.ts';
import { Keypad } from '../ui/keypad.tsx';
import { STAFF_SHEET_IDLE_MS } from './idle.ts';
import { SHEET_IDS, SheetButton, SheetFrame, type SheetIds, SheetNote } from './sheet-frame.tsx';
import '../result/approval-tray.css';

const LENGTH = 6;

/** Six dots and the shared keypad. The digits live only in `usePinDraft`; the pad hands them over once. */
export function StaffPin({
  title,
  busy,
  locked = false,
  error,
  shake,
  onPin,
  onCancel,
  cancelLabel,
  backLabel,
  hint = null,
  testId = 'ssheet-pin',
  ids = SHEET_IDS,
}: {
  title: string;
  busy: boolean;
  /** Too many wrong PINs, or sign-in off: the keys stop. */
  locked?: boolean;
  error: string | null;
  /** Counts refusals: each one restarts the dots' shake. */
  shake: number;
  onPin: (pin: string) => void;
  onCancel: () => void;
  cancelLabel: string;
  backLabel: string;
  /** One line under the dots, when there is something else to try. */
  hint?: string | null;
  testId?: string;
  ids?: SheetIds;
}) {
  const pin = usePinDraft({
    length: LENGTH,
    idleMs: STAFF_SHEET_IDLE_MS,
    disabled: busy || locked,
    onFull: onPin,
  });
  return (
    <SheetFrame
      testId={testId}
      backTestId={ids.back}
      title={title}
      onBack={onCancel}
      backLabel={backLabel}
    >
      <div className="ssheet-pad">
        <PinDots
          count={busy ? LENGTH : pin.count}
          length={LENGTH}
          shake={shake}
          invalid={error !== null && !locked}
          off={locked}
        />
        <div className="ssheet-notes">
          {error ? <SheetNote>{error}</SheetNote> : hint ? <SheetNote>{hint}</SheetNote> : null}
        </div>
        <fieldset className="ssheet-keys" aria-label={title}>
          <Keypad disabled={busy || locked} onDigit={pin.push} onDelete={pin.pop} />
        </fieldset>
        <SheetButton tone="quiet" onClick={onCancel} testId={ids.cancel}>
          {cancelLabel}
        </SheetButton>
      </div>
    </SheetFrame>
  );
}
