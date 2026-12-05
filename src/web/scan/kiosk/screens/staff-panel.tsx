import { ChevronRight, LogOut, Pause, Play, ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../../shared/kiosk-refusal.ts';
import { formatTime } from '../../../lib/format.ts';
import type { KioskController } from '../controller.ts';
import { staffErrorOf, staffErrorText } from '../staff-errors.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { PanelNote, PanelShell } from './panel-shell.tsx';
import { StaffPin } from './staff-pin.tsx';
import './kiosk-staff.css';

const S = KIOSK_COPY.staff;
type Staff = Extract<KioskScreen, { s: 'staff' }>;
const LOCKED_CODES = ['KIOSK_PIN_LOCKED', 'KIOSK_STAFF_SIGN_IN_OFF', 'KIOSK_PIN_RESET'];

function Row({
  icon,
  label,
  sub,
  onClick,
  disabled,
  testId,
}: {
  icon: ReactNode;
  label: string;
  sub?: string | null;
  onClick: () => void;
  disabled: boolean;
  testId: string;
}) {
  return (
    <button
      type="button"
      className="kstaff-row"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <span className="kstaff-row-icon" aria-hidden>
        {icon}
      </span>
      <span className="kstaff-row-text">
        <span>{label}</span>
        {sub ? <small>{sub}</small> : null}
      </span>
      <ChevronRight aria-hidden className="kstaff-row-go" />
    </button>
  );
}

/** The staff menu after a PIN: admit the last refusal, check someone in, pause or resume, unpair. */
function Menu({
  state,
  screen,
  staff,
  dispatch,
}: {
  state: KioskState;
  screen: Staff;
  staff: KioskController['staff'];
  dispatch: Dispatch;
}) {
  const [step, setStep] = useState<'menu' | 'unsent' | 'unpair'>('menu');
  const [unsent, setUnsent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const paused = state.halt === 'paused';
  const tz = state.config?.timeZone ?? 'America/Los_Angeles';
  const at = state.lastRefusal;
  const fresh = !paused && at !== null && state.now - at < LAST_REFUSAL_FRESH_MS;
  const run = async (call: () => Promise<unknown>, onFail?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await call();
    } catch (e) {
      setError(staffErrorOf(e));
      onFail?.();
    } finally {
      setBusy(false);
    }
  };
  const who = screen.who
    ? S.signedInAs.replace('{name}', screen.who.name).replace('{role}', screen.who.role)
    : '';
  if (step === 'unsent')
    return (
      <PanelShell
        testId="kiosk-staff-unsent"
        title={(unsent === 1 ? S.unsentTitleOne : S.unsentTitle).replace('{count}', String(unsent))}
        onBack={() => setStep('menu')}
      >
        <KioskButton full onClick={() => setStep('unpair')} testId="kiosk-staff-unsent-exit">
          {S.unsentExit}
        </KioskButton>
        <KioskButton
          full
          tone="quiet"
          onClick={() => setStep('menu')}
          testId="kiosk-staff-unsent-keep"
        >
          {S.unsentKeep}
        </KioskButton>
      </PanelShell>
    );
  if (step === 'unpair')
    return (
      <StaffPin
        testId="kiosk-staff-unpair"
        title={S.unpairTitle}
        busy={busy}
        error={error}
        shake={shake}
        onCancel={() => {
          setError(null);
          setStep('menu');
        }}
        onPin={(pin) =>
          void run(
            () => staff.exit(pin),
            () => setShake((n) => n + 1),
          )
        }
      />
    );
  return (
    <PanelShell testId="kiosk-staff-menu" title={who} onBack={() => dispatch({ type: 'done' })}>
      <div className="kstaff-rows">
        {fresh ? (
          <Row
            testId="kiosk-staff-admit"
            icon={<ShieldCheck />}
            label={S.admitAnyway}
            sub={S.lastAt.replace('{time}', formatTime(at, tz))}
            disabled={busy}
            onClick={() => void run(() => staff.admit({ lastRefusal: true }))}
          />
        ) : null}
        <Row
          testId="kiosk-staff-pause"
          icon={paused ? <Play /> : <Pause />}
          label={paused ? S.resume : S.pause}
          disabled={busy}
          onClick={() => void run(() => (paused ? staff.resume() : staff.pause()))}
        />
        <Row
          testId="kiosk-staff-exit"
          icon={<LogOut />}
          label={S.exit}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const n = await staff.unsent();
              setUnsent(n);
              setStep(n > 0 ? 'unsent' : 'unpair');
            })
          }
        />
      </div>
      <div className="kstaff-note">{error ? <PanelNote>{error}</PanelNote> : null}</div>
      <KioskButton full onClick={() => dispatch({ type: 'done' })} testId="kiosk-staff-done">
        {S.done}
      </KioskButton>
    </PanelShell>
  );
}

/** The staff screen: the PIN pad, then the menu. The menu locks 20 s after the last touch. */
export function StaffPanel({
  state,
  screen,
  staff,
  dispatch,
}: {
  state: KioskState;
  screen: Staff;
  staff: KioskController['staff'];
  dispatch: Dispatch;
}) {
  if (screen.phase === 'menu')
    return <Menu state={state} screen={screen} staff={staff} dispatch={dispatch} />;
  const locked = screen.error !== null && LOCKED_CODES.includes(screen.error);
  return (
    <StaffPin
      title={screen.challenge ? S.badgePinTitle : S.pinTitle}
      busy={screen.busy}
      locked={locked}
      error={screen.error ? staffErrorText(screen.error) : null}
      shake={screen.refusals}
      hint={screen.challenge ? null : S.badgeScan}
      onPin={(pin) => dispatch({ type: 'staffPin', pin })}
      onCancel={() => dispatch({ type: 'done' })}
    />
  );
}
