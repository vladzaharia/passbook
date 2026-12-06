import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { ListenTray } from '../boot/badge-trays.tsx';
import { signInMethods } from '../boot/staff-sign-in.tsx';
import { useBadgeInput, useSignInClaims } from '../boot/use-badge-input.ts';
import { useBadgeSignIn } from '../boot/use-badge-sign-in.ts';
import type { CameraStatus } from '../machine/types.ts';
import { BadgeIn } from '../staff-sheet/badge-in.tsx';
import { StaffHotspot } from '../staff-sheet/staff-hotspot.tsx';
import { deviceLine, StaffMenu } from './staff-menu.tsx';

const S = KIOSK_COPY.staff;
const IDS = {
  back: 'mq-staff-back',
  cancel: 'mq-staff-cancel',
  device: 'mq-staff-device',
  done: 'mq-staff-done',
};

const NO_WAYS = { camera: false, hid: false, nfc: false };

type Phase = 'closed' | 'badge' | 'pin' | 'menu';

/** A touch screen can take a hold; a pointer-only display has no way to start one. */
const touchable = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

/**
 * Staff on a Marquee screen. Hold the top-left corner: the badge first, then the PIN. The sheet has
 * Pause, Sound and Reload and closes after 20 s idle. Nothing here shows on the customer's picture.
 */
export function StaffEntry({
  session,
  api,
  paused,
  online,
  onPauseToggle,
  holdMs,
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  force = false,
}: {
  session: ScanSession;
  api: ScanApi;
  paused: boolean;
  online: boolean;
  onPauseToggle: () => void;
  holdMs?: number;
  userAgent?: string;
  /** Gallery and tests: show the hotspot without a touch screen. */
  force?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>('closed');
  const [who, setWho] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const methods = signInMethods(session);
  const claims = useSignInClaims();
  const badge = useBadgeSignIn(api, claims, async () => undefined);
  const video = useRef<HTMLVideoElement | null>(null);
  const listening = phase === 'badge' && badge.view === 'listen' && badge.step === 'listening';
  const onCamera = useCallback((_status: CameraStatus) => undefined, []);
  const input = useBadgeInput(claims, session, video, listening, onCamera);

  const close = useCallback(() => {
    badge.close();
    setPhase('closed');
    setError(null);
    void api.staffSignOut().catch(() => undefined);
  }, [badge, api]);

  const open = () => {
    setError(null);
    if (methods.badge) {
      setPhase('badge');
      badge.open();
    } else setPhase('pin');
  };

  const signedName = badge.view === 'signed' ? badge.signed?.staff?.name : undefined;
  useEffect(() => {
    if (!signedName) return;
    setWho(signedName);
    setPhase('menu');
  }, [signedName]);
  const toPin = () => {
    badge.close();
    setPhase('pin');
  };
  const submit = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.staffSignIn({ pin });
      setWho(next.staff?.name ?? '');
      setPhase('menu');
    } catch {
      setError(COPY.cantSignIn);
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  if (!force && !touchable()) return null;
  if (phase === 'closed') return <StaffHotspot onOpen={open} {...(holdMs ? { holdMs } : {})} />;
  return (
    <div className="mq-staff" data-phase={phase}>
      {phase === 'badge' ? (
        <ListenTray
          step={badge.step}
          line={badge.line}
          video={video}
          nfc={input.nfc}
          onName={methods.pin ? toPin : undefined}
          onClose={close}
        />
      ) : null}
      {phase === 'pin' ? (
        <BadgeIn
          testId="mq-staff-pin"
          ids={IDS}
          purpose="sheet"
          phase={badge.view === 'pin' ? 'pin' : 'read'}
          challenge={null}
          allowStaffPin
          ways={NO_WAYS}
          now={Date.now}
          locked={false}
          busy={busy}
          error={error}
          shake={shake}
          cancelLabel={S.cancel}
          backLabel={KIOSK_COPY.walkIn.back}
          onPin={(pin) => void submit(pin)}
          onCancel={close}
        />
      ) : null}
      {phase === 'menu' ? (
        <StaffMenu
          who={who}
          device={deviceLine(session.scanner?.name, online, userAgent)}
          paused={paused}
          soundAvailable={session.scanner?.settings?.sound === true}
          onPauseToggle={onPauseToggle}
          onDone={close}
        />
      ) : null}
    </div>
  );
}
