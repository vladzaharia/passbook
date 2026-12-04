import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { PinDots } from '../../result/approval-parts.tsx';
import { usePinDraft } from '../../result/use-pin-draft.ts';
import { Keypad } from '../../ui/keypad.tsx';
import { KioskButton } from './kiosk-chrome.tsx';
import { PanelNote, PanelShell } from './panel-shell.tsx';
import './kiosk-staff.css';
import '../../result/approval-tray.css';

const LENGTH = 6;
/** A keyed PIN is dropped after this long with no key. */
const IDLE_MS = 20_000;

/** Six dots and the shared keypad. The digits live only in `usePinDraft`; the pad hands them over once. */
export function StaffPin({
  title,
  busy,
  locked = false,
  error,
  shake,
  onPin,
  onCancel,
  hint = null,
  testId = 'kiosk-staff-pin',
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
  /** One line under the dots, when there is something else to try. */
  hint?: string | null;
  testId?: string;
}) {
  const pin = usePinDraft({
    length: LENGTH,
    idleMs: IDLE_MS,
    disabled: busy || locked,
    onFull: onPin,
  });
  return (
    <PanelShell testId={testId} title={title} onBack={onCancel}>
      <div className="kstaff-pad">
        <PinDots
          count={busy ? LENGTH : pin.count}
          length={LENGTH}
          shake={shake}
          invalid={error !== null && !locked}
          off={locked}
        />
        <div className="kstaff-note">
          {error ? <PanelNote>{error}</PanelNote> : hint ? <PanelNote>{hint}</PanelNote> : null}
        </div>
        <fieldset className="kkeys" data-layout="digits" aria-label={title}>
          <Keypad disabled={busy || locked} onDigit={pin.push} onDelete={pin.pop} />
        </fieldset>
        <KioskButton tone="quiet" full onClick={onCancel} testId="kiosk-staff-cancel">
          {KIOSK_COPY.staff.cancel}
        </KioskButton>
      </div>
    </PanelShell>
  );
}
