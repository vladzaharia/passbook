import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SCREEN_ACT_TTL_MS, type ScreenAct } from '../../../shared/contracts/scan-screen-act.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { staffActLine } from '../../../shared/copy/staff-sheet.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { badgeClock, useBadgeInput, useSignInClaims } from '../boot/use-badge-input.ts';
import type { CameraStatus } from '../machine/types.ts';
import { cameraDisabledFor } from '../platform/camera-disabled.ts';
import { sound } from '../sound/player.ts';
import { BadgeIn } from '../staff-sheet/badge-in.tsx';
import { StaffHotspot } from '../staff-sheet/staff-hotspot.tsx';
import { useIdleClose } from '../staff-sheet/use-idle-close.ts';
import { createScreenActApi } from './screen-act-api.ts';
import { type ActFlow, type ActStep, openScreenAct } from './screen-act-flow.ts';
import { deviceLine, StaffMenu } from './staff-menu.tsx';

const S = KIOSK_COPY.staff;
const IDS = {
  back: 'mq-staff-back',
  cancel: 'mq-staff-cancel',
  device: 'mq-staff-device',
  done: 'mq-staff-done',
};

type Phase = 'closed' | 'menu' | 'badge' | 'pin';

/** A touch screen can take a hold; a pointer-only display has no way to start one. */
const touchable = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

/**
 * Staff on a Marquee screen. Hold the top-left corner for the sheet: Pause, Sound and Reload. Each act
 * takes a badge, then the personal PIN where asked, and is done only once the server redeems its grant.
 * The sheet closes after 20 s idle. Nothing here shows on the customer's picture.
 */
export function StaffEntry({
  session,
  api,
  paused,
  online,
  onPauseToggle,
  onOpenChange,
  onReload = () => location.reload(),
  holdMs,
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  force = false,
}: {
  session: ScanSession;
  api: ScanApi;
  paused: boolean;
  online: boolean;
  onPauseToggle: () => void;
  /** The sheet is open (any step) or closed again; the screen holds its brightness while staff work. */
  onOpenChange?: (open: boolean) => void;
  onReload?: () => void;
  holdMs?: number;
  userAgent?: string;
  /** Gallery and tests: show the hotspot without a touch screen. */
  force?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>('closed');
  const [act, setAct] = useState<ScreenAct | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [until, setUntil] = useState(0);
  const [soundOn, setSoundOn] = useState(() => sound.enabled());
  const flow = useRef<ActFlow | null>(null);
  const reportOpen = useRef(onOpenChange);
  reportOpen.current = onOpenChange;
  useEffect(() => {
    reportOpen.current?.(phase !== 'closed');
  }, [phase]);
  useEffect(() => () => reportOpen.current?.(false), []);
  const claims = useSignInClaims();
  const acts = useMemo(() => createScreenActApi(api), [api]);
  const video = useRef<HTMLVideoElement | null>(null);
  const nfcLive = useRef(false);
  const onCamera = useCallback((status: CameraStatus) => {
    if ((status === 'blocked' || status === 'unavailable') && !nfcLive.current)
      setError(SCAN_BADGE_COPY.cantSignIn);
  }, []);
  const listening = phase === 'badge' && !busy;
  const input = useBadgeInput(claims, session, video, listening, onCamera);
  nfcLive.current = input.nfc;
  const ways = {
    camera: !cameraDisabledFor(session, session.scanner),
    hid: true,
    nfc: input.nfc,
  };

  const end = useCallback(() => {
    flow.current?.cancel();
    flow.current = null;
  }, []);
  useEffect(() => end, [end]);

  const close = useCallback(() => {
    end();
    setPhase('closed');
    setAct(null);
    setError(null);
    setBusy(false);
  }, [end]);
  useIdleClose(close, undefined, phase === 'closed' || phase === 'menu');

  const apply = (done: ScreenAct) => {
    if (done === 'pause') onPauseToggle();
    else if (done === 'sound') {
      sound.setEnabled(!sound.enabled());
      setSoundOn(sound.enabled());
    } else onReload();
    close();
  };

  /** Each act asks for its own grant: a badge, then the PIN where the level asks for it. */
  const ask = (next: ScreenAct) => {
    end();
    setAct(next);
    setError(null);
    setBusy(false);
    setPhase('badge');
    let ended = false;
    const opened = openScreenAct({ api: acts, claims, clock: badgeClock }, next, {
      step: (step: ActStep, expiresAt?: number) => {
        setBusy(step === 'checking');
        if (step === 'pin') {
          setUntil(expiresAt ?? Date.now() + SCREEN_ACT_TTL_MS);
          setPhase('pin');
        }
      },
      wrongPin: () => {
        setError(staffActLine('PIN_INVALID'));
        setShake((n) => n + 1);
      },
      result: (result) => {
        ended = true;
        flow.current = null;
        setBusy(false);
        if (result.kind === 'done') return apply(result.act);
        if (result.kind === 'refused') setError(staffActLine(result.code));
        setPhase('menu');
      },
    });
    if (!ended) flow.current = opened;
  };

  const open = () => {
    setError(null);
    setPhase('menu');
  };

  if (!force && !touchable()) return null;
  if (phase === 'closed') return <StaffHotspot onOpen={open} {...(holdMs ? { holdMs } : {})} />;
  return (
    <div className="mq-staff" data-phase={phase}>
      {phase === 'badge' || phase === 'pin' ? (
        <>
          <BadgeIn
            testId="mq-staff-pin"
            ids={IDS}
            purpose="sheet"
            phase={phase === 'pin' ? 'pin' : 'read'}
            challenge={phase === 'pin' ? { id: act ?? '', expiresAt: until } : null}
            allowStaffPin={false}
            ways={ways}
            now={Date.now}
            locked={false}
            busy={busy}
            error={error}
            shake={shake}
            cancelLabel={S.cancel}
            backLabel={KIOSK_COPY.walkIn.back}
            onPin={(pin) => flow.current?.submitPin(pin)}
            onCancel={() => {
              end();
              setPhase('menu');
              setError(null);
            }}
          />
          <video ref={video} className="scan-sr" muted playsInline aria-hidden />
        </>
      ) : null}
      {phase === 'menu' ? (
        <StaffMenu
          device={deviceLine(session.scanner?.name, online, userAgent)}
          paused={paused}
          soundAvailable={session.scanner?.settings?.sound === true}
          soundOn={soundOn}
          error={error}
          onPauseToggle={() => ask('pause')}
          onSoundToggle={() => ask('sound')}
          onReload={() => ask('reload')}
          onDone={close}
        />
      ) : null}
    </div>
  );
}
