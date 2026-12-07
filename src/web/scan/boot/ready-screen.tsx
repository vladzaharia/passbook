import { lazy, Suspense } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { buttonVariants } from '../../ui/button-variants.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanState } from '../machine/types.ts';
import type { ClaimsSlot } from '../platform/claims-slot.ts';
import { ScanShell } from '../ui/scan-shell.tsx';
import { Stage } from '../ui/stage.tsx';
import { KioskBootLazy } from './kiosk-boot-lazy.tsx';
import { isKioskDevice } from './kiosk-select.ts';
import { needsPinReset } from './pin-reset-state.ts';
import { SessionStateCard } from './session-state-card.tsx';

const Paired = lazy(() => import('../paired.tsx').then((m) => ({ default: m.Paired })));
const LiveScreen = lazy(() =>
  import('../live/live-screen.tsx').then((m) => ({ default: m.LiveScreen })),
);
const ClosedCard = lazy(() => import('./closed-card.tsx').then((m) => ({ default: m.ClosedCard })));
const StaffPinReset = lazy(() =>
  import('./staff-pin-reset.tsx').then((m) => ({ default: m.StaffPinReset })),
);
const StaffSignIn = lazy(() =>
  import('./staff-sign-in.tsx').then((m) => ({ default: m.StaffSignIn })),
);

/** The screen for a ready session: state card, kiosk, live display, staff sign-in, hours, or the door. */
export function ReadyScreen({
  session,
  api,
  claims,
  canManage,
  onChoose,
  onMachine,
  refetch,
  heartbeat,
  exitKiosk,
}: {
  session: ScanSession;
  api: ScanApi;
  claims: ClaimsSlot;
  canManage: boolean;
  onChoose: () => void;
  onMachine: (machine: ScanState | null) => void;
  refetch: () => Promise<void>;
  heartbeat: () => Promise<unknown>;
  exitKiosk: () => void;
}) {
  if (session.workspace && session.workspace.session.status !== 'active')
    return (
      <SessionStateCard
        session={session}
        status={session.workspace.session.status}
        canManage={canManage}
        onChoose={onChoose}
      />
    );
  if (isKioskDevice(session))
    return (
      <KioskBootLazy
        scannerId={session.scanner?.id ?? ''}
        session={session}
        api={api}
        onExit={exitKiosk}
      />
    );
  if (!isStaffDeviceRole(session.scanner?.deviceRole) && session.scanner !== null)
    return <LiveScreen session={session} refetch={refetch} heartbeat={heartbeat} api={api} />;
  if (session.state === 'staff_required')
    return (
      <Suspense fallback={<ScanShell branding={session.branding} cardMode="boot" />}>
        <StaffSignIn session={session} api={api} refetch={refetch} claims={claims} />
      </Suspense>
    );
  if (needsPinReset(session))
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={
          <Suspense fallback={null}>
            <StaffPinReset session={session} api={api} refetch={refetch} />
          </Suspense>
        }
      />
    );
  if (session.state === 'unassigned')
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={
          <Stage
            kind="plain"
            title="Not set up"
            line="Assign templates in Scanning."
            action={
              <button className={buttonVariants()} type="button" onClick={() => void refetch()}>
                Try again
              </button>
            }
          />
        }
      />
    );
  const hours = session.workspace?.session.window;
  if (hours && !hours.open)
    return (
      <ScanShell
        branding={session.branding}
        cardMode="boot"
        card={
          <Suspense fallback={null}>
            <ClosedCard session={session} api={api} refetch={refetch} />
          </Suspense>
        }
      />
    );
  return (
    <Paired
      key={session.scanner?.id ?? 'admin'}
      session={session}
      api={api}
      refetch={refetch}
      claims={claims}
      onMachine={onMachine}
    />
  );
}
