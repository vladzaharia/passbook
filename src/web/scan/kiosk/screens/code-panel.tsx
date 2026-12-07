import { Delete, LogIn } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { GUEST_CODE_LENGTH } from '../../../../shared/contracts/guest-codes.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { SCAN_TRAY_COPY } from '../../../../shared/copy/scan-tray.ts';
import { crockfordCode } from '../../../ui/code-field.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import type { KioskScreen } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { applyKey, KioskKeyboard } from './kiosk-keyboard.tsx';
import { PanelNote, PanelShell, PRIVATE_INPUT } from './panel-shell.tsx';

type Code = Extract<KioskScreen, { s: 'code' }>;

/** Six cells in two groups of three over one real input, so a hardware keyboard or a paste still lands. */
function KioskCode({
  value,
  disabled,
  failed,
  onChange,
}: {
  value: string;
  disabled: boolean;
  failed: boolean;
  onChange: (next: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // On open, when a send ends and after Try again: a disabled input drops focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `failed` flips on Try again, which must refocus though `disabled` stays false
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled, failed]);
  const cell = (i: number) => (
    <span
      key={i}
      className="kcode-cell"
      aria-hidden
      data-active={i === Math.min(value.length, GUEST_CODE_LENGTH - 1) ? '' : undefined}
    >
      {value[i] ?? ''}
    </span>
  );
  const half = GUEST_CODE_LENGTH / 2;
  const idx = Array.from({ length: GUEST_CODE_LENGTH }, (_, i) => i);
  return (
    <div className="kcode" data-failed={failed ? '' : undefined}>
      <div className="kcode-group">{idx.slice(0, half).map(cell)}</div>
      <div className="kcode-group">{idx.slice(half).map(cell)}</div>
      <ScanTextField
        {...PRIVATE_INPUT}
        ref={ref}
        id="kiosk-code-input"
        className="kcode-input"
        aria-label={KIOSK_COPY.code.title}
        aria-invalid={failed || undefined}
        inputMode="none"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onValueRestore={onChange}
      />
    </div>
  );
}

/** "I have a code": six characters of the guest code alphabet, then the same chooser or confirm as Find me. */
export function CodePanel({ screen, dispatch }: { screen: Code; dispatch: Dispatch }) {
  const { value, busy, failed } = screen;
  const ready = value.length === GUEST_CODE_LENGTH && !busy;
  const set = (next: string) =>
    dispatch({ type: 'edit', value: crockfordCode(next, GUEST_CODE_LENGTH) });
  const go = () => {
    if (ready) dispatch({ type: 'codeGo' });
  };
  return (
    <PanelShell
      testId="kiosk-code"
      title={KIOSK_COPY.code.title}
      onBack={() => dispatch({ type: 'done' })}
    >
      <form
        className="kpanel-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <KioskCode value={value} disabled={busy} failed={failed} onChange={set} />
        <div className="kpanel-keys" data-held={failed ? '' : undefined}>
          {failed ? <PanelNote>{KIOSK_COPY.code.bad}</PanelNote> : null}
          <div className="kpanel-keys-pad" inert={failed}>
            <KioskKeyboard
              layout="code"
              onKey={(k) => set(applyKey(value, k, 'code', GUEST_CODE_LENGTH))}
              onBack={() => set(applyKey(value, 'back', 'code'))}
            />
          </div>
        </div>
        <div className="kpanel-foot" data-pair={failed ? '' : undefined}>
          {failed ? (
            <KioskButton
              tone="quiet"
              full
              onClick={() => dispatch({ type: 'open', to: 'help' })}
              testId="kiosk-code-help"
            >
              {KIOSK_COPY.home.help}
            </KioskButton>
          ) : (
            <button
              type="button"
              className="kpanel-del"
              aria-label={SCAN_TRAY_COPY.delete}
              disabled={busy || value.length === 0}
              onClick={() => set(applyKey(value, 'back', 'code'))}
            >
              <Delete aria-hidden />
            </button>
          )}
          <KioskButton
            full
            testId="kiosk-code-go"
            icon={failed ? undefined : <LogIn aria-hidden />}
            disabled={!failed && !ready && !busy}
            busy={busy}
            onClick={failed ? () => dispatch({ type: 'edit', value: '' }) : go}
          >
            {failed ? KIOSK_COPY.findMe.tryAgain : KIOSK_COPY.code.checkIn}
          </KioskButton>
        </div>
      </form>
    </PanelShell>
  );
}
