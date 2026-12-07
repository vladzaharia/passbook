import { ChevronRight, Pause, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { STAFF_SHEET_COPY } from '../../../shared/copy/staff-sheet.ts';
import { ScanLockup } from '../ui/scan-lockup.tsx';
import { SHEET_IDS, SheetButton, SheetFrame, type SheetIds, SheetNote } from './sheet-frame.tsx';
import { useIdleClose } from './use-idle-close.ts';

export interface StaffSheetItem {
  id: string;
  testId: string;
  icon: ReactNode;
  label: string;
  sub?: string | null;
  onClick: () => void;
  disabled?: boolean;
  /** Replaces the chevron: a state such as On or Off. */
  value?: string;
}

/**
 * The staff half sheet: Pause or Resume in a fixed first slot with fixed labels, then the device's own
 * items in the order given, a device line, one error line and Done. The PIN pad and the idle limit are
 * and the idle close are in this folder, so every device that hosts the sheet behaves the same.
 */
export function StaffSheet({
  testId,
  title,
  backLabel,
  doneLabel,
  paused,
  pauseTestId,
  items,
  device,
  error,
  busy,
  onPauseToggle,
  onDone,
  ids = SHEET_IDS,
}: {
  testId: string;
  title: string;
  backLabel: string;
  doneLabel: string;
  paused: boolean;
  pauseTestId: string;
  items: readonly StaffSheetItem[];
  /** The device line: name, connection, version. */
  device?: string | null;
  error?: string | null;
  busy: boolean;
  onPauseToggle: () => void;
  onDone: () => void;
  ids?: SheetIds;
}) {
  useIdleClose(onDone);
  return (
    <SheetFrame
      testId={testId}
      backTestId={ids.back}
      title={title}
      onBack={onDone}
      backLabel={backLabel}
      aside={<ScanLockup mono />}
    >
      <div className="ssheet-rows">
        <SheetRow
          testId={pauseTestId}
          icon={paused ? <Play /> : <Pause />}
          label={paused ? STAFF_SHEET_COPY.resume : STAFF_SHEET_COPY.pause}
          disabled={busy}
          onClick={onPauseToggle}
        />
        {items.map((it) => (
          <SheetRow key={it.id} {...it} disabled={it.disabled || busy} />
        ))}
      </div>
      {device ? (
        <p className="ssheet-device" data-testid={ids.device}>
          {device}
        </p>
      ) : null}
      <div className="ssheet-notes">{error ? <SheetNote>{error}</SheetNote> : null}</div>
      <SheetButton onClick={onDone} testId={ids.done}>
        {doneLabel}
      </SheetButton>
    </SheetFrame>
  );
}

function SheetRow({
  icon,
  label,
  sub,
  value,
  onClick,
  disabled,
  testId,
}: Omit<StaffSheetItem, 'id'>) {
  return (
    <button
      type="button"
      className="ssheet-row"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <span className="ssheet-row-icon" aria-hidden>
        {icon}
      </span>
      <span className="ssheet-row-text">
        <span>{label}</span>
        {sub ? <small>{sub}</small> : null}
      </span>
      {value ? (
        <span className="ssheet-row-value">{value}</span>
      ) : (
        <ChevronRight aria-hidden className="ssheet-row-go" />
      )}
    </button>
  );
}
