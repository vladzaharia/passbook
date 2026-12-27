import { LogOut, RotateCw, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { parseNativeUserAgent } from '../../../../shared/contracts/native-shell.ts';
import { BRIGHTNESS_DEFAULTS } from '../../../../shared/contracts/screen-brightness.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { BRIGHTNESS_COPY } from '../../../../shared/copy/screen-brightness.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../../shared/kiosk-refusal.ts';
import { formatTime } from '../../../lib/format.ts';
import { sound } from '../../sound/player.ts';
import { BadgeIn } from '../../staff-sheet/badge-in.tsx';
import { SheetButton, SheetFrame, type SheetIds } from '../../staff-sheet/sheet-frame.tsx';
import { StaffSheet, type StaffSheetItem } from '../../staff-sheet/staff-sheet.tsx';
import type { KioskController } from '../controller.ts';
import { staffErrorOf, staffErrorText } from '../staff-errors.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import type { Dispatch } from './kiosk-chrome.tsx';
import { stationSoundOf } from './use-kiosk-cue.ts';
import { nfcWired } from './use-kiosk-input.ts';

const S = KIOSK_COPY.staff;
type Staff = Extract<KioskScreen, { s: 'staff' }>;
const BACK = KIOSK_COPY.walkIn.back;
/** Lobby's own test ids on the shared sheet's controls. */
const IDS: SheetIds = {
  back: 'kiosk-panel-back',
  cancel: 'kiosk-staff-cancel',
  device: 'kiosk-staff-device',
  done: 'kiosk-staff-done',
};
const NO_WAYS = { camera: false, hid: false, nfc: false };
const LOCKED_CODES = ['KIOSK_PIN_LOCKED', 'KIOSK_STAFF_SIGN_IN_OFF', 'KIOSK_PIN_RESET'];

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
  const [soundOn, setSoundOn] = useState(() => sound.enabled());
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
      <SheetFrame
        testId="kiosk-staff-unsent"
        backTestId={IDS.back}
        title={(unsent === 1 ? S.unsentTitleOne : S.unsentTitle).replace('{count}', String(unsent))}
        onBack={() => setStep('menu')}
        backLabel={BACK}
      >
        <SheetButton onClick={() => setStep('unpair')} testId="kiosk-staff-unsent-exit">
          {S.unsentExit}
        </SheetButton>
        <SheetButton tone="quiet" onClick={() => setStep('menu')} testId="kiosk-staff-unsent-keep">
          {S.unsentKeep}
        </SheetButton>
      </SheetFrame>
    );
  if (step === 'unpair')
    return (
      <BadgeIn
        testId="kiosk-staff-unpair"
        ids={IDS}
        purpose="unpair"
        phase="read"
        challenge={null}
        allowStaffPin
        ways={NO_WAYS}
        now={() => state.now}
        cancelLabel={S.cancel}
        backLabel={BACK}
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
  const native = parseNativeUserAgent(navigator.userAgent);
  const dimming = state.config?.brightness;
  const mode = dimming?.mode ?? BRIGHTNESS_DEFAULTS.mode;
  const device = [
    state.config?.name,
    state.net.online ? S.online : S.offline,
    native ? native.version : S.web,
    `${BRIGHTNESS_COPY.section} ${
      mode === 'fixed'
        ? `${dimming?.fixed ?? BRIGHTNESS_DEFAULTS.fixed}%`
        : BRIGHTNESS_COPY.modes[mode]
    }`,
  ]
    .filter(Boolean)
    .join(' · ');
  const items: StaffSheetItem[] = [];
  if (fresh)
    items.push({
      id: 'admit',
      testId: 'kiosk-staff-admit',
      icon: <ShieldCheck />,
      label: S.admitAnyway,
      sub: S.lastAt.replace('{time}', formatTime(at, tz)),
      disabled: busy,
      onClick: () => void run(() => staff.admit({ lastRefusal: true })),
    });
  items.push(
    ...(stationSoundOf(state.config)
      ? [
          {
            id: 'sound',
            testId: 'kiosk-staff-sound',
            icon: soundOn ? <Volume2 /> : <VolumeX />,
            label: S.sound,
            value: soundOn ? S.on : S.off,
            onClick: () => {
              sound.setEnabled(!soundOn);
              setSoundOn(!soundOn);
            },
          },
        ]
      : []),
    {
      id: 'reload',
      testId: 'kiosk-staff-reload',
      icon: <RotateCw />,
      label: S.reload,
      onClick: () => location.reload(),
    },
    {
      id: 'exit',
      testId: 'kiosk-staff-exit',
      icon: <LogOut />,
      label: S.exit,
      disabled: busy,
      onClick: () =>
        void run(async () => {
          const n = await staff.unsent();
          setUnsent(n);
          setStep(n > 0 ? 'unsent' : 'unpair');
        }),
    },
  );
  return (
    <StaffSheet
      testId="kiosk-staff-menu"
      ids={IDS}
      title={who}
      backLabel={BACK}
      doneLabel={S.done}
      paused={paused}
      pauseTestId="kiosk-staff-pause"
      items={items}
      device={device}
      error={error}
      busy={busy}
      onPauseToggle={() => void run(() => (paused ? staff.resume() : staff.pause()))}
      onDone={() => dispatch({ type: 'done' })}
    />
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
  const cfg = state.config;
  const ways = { camera: true, hid: true, nfc: Boolean(cfg?.nfcReader.use) && nfcWired() };
  return (
    <BadgeIn
      testId="kiosk-staff-pin"
      ids={IDS}
      purpose="sheet"
      phase={screen.challenge ? 'pin' : 'read'}
      challenge={screen.challenge}
      allowStaffPin={!screen.privateReview}
      ways={ways}
      busy={screen.busy}
      locked={locked}
      error={screen.error ? staffErrorText(screen.error) : null}
      shake={screen.refusals}
      cancelLabel={S.cancel}
      backLabel={BACK}
      now={() => state.now}
      onPin={(pin) => dispatch({ type: 'staffPin', pin })}
      onCancel={() => dispatch({ type: 'done' })}
    />
  );
}
