import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import type { ScanAdminScopeSchema } from '../../shared/contracts/scan.ts';
import { SESSION_ENDED_COPY, TRY_AGAIN_COPY } from '../../shared/copy/scan-ended.ts';
import { isStaffDeviceRole } from '../../shared/scan-roles.ts';
import { errorMessage } from '../lib/errors.ts';
import { buttonVariants } from '../ui/button-variants.ts';
import { createLazyScanApi } from './api/lazy-api.ts';
import { blockedCopy } from './boot/blocked-copy.ts';
import { isKioskDevice } from './boot/kiosk-select.ts';
import { needsPinReset } from './boot/pin-reset-state.ts';
import { useDeviceReport } from './boot/use-device-report.ts';
import { usePlatformSession } from './boot/use-platform-session.ts';
import { useScanManageAccess } from './boot/use-scan-manage-access.ts';
import { createCsrfHolder, useScanSession } from './boot/use-scan-session.ts';
import { useWindowEdge } from './boot/use-window-edge.ts';
import type { ScanState } from './machine/types.ts';
import type { ClaimsSlot } from './platform/claims-slot.ts';
import { requestTypeCheck, watch } from './type-switch/state.ts';
import { useTypeWatch } from './type-switch/use-type-watch.ts';
import { pausedLine, UI_COPY } from './ui/copy.ts';
import { ScanShell } from './ui/scan-shell.tsx';
import { Stage, StageChecking } from './ui/stage.tsx';

const PairView = lazy(() => import('./boot/pair-view.tsx').then((m) => ({ default: m.PairView })));
const PairConfirm = lazy(() =>
  import('./boot/pair-confirm.tsx').then((m) => ({ default: m.PairConfirm })),
);
const Paired = lazy(() => import('./paired.tsx').then((m) => ({ default: m.Paired })));
const AdminStart = lazy(() =>
  import('./boot/admin-start.tsx').then((m) => ({ default: m.AdminStart })),
);
const StaffStart = lazy(() =>
  import('./boot/staff-scope.tsx').then((m) => ({ default: m.StaffStart })),
);
const KioskBoot = lazy(() =>
  import('./boot/kiosk-boot.tsx').then((m) => ({ default: m.KioskBoot })),
);
const LiveScreen = lazy(() =>
  import('./live/live-screen.tsx').then((m) => ({ default: m.LiveScreen })),
);

const ClosedCard = lazy(() =>
  import('./boot/closed-card.tsx').then((m) => ({ default: m.ClosedCard })),
);
const StaffPinReset = lazy(() =>
  import('./boot/staff-pin-reset.tsx').then((m) => ({ default: m.StaffPinReset })),
);

const StaffSignIn = lazy(() =>
  import('./boot/staff-sign-in.tsx').then((m) => ({ default: m.StaffSignIn })),
);

function ScanBoot() {
  const platform = usePlatformSession();
  const canManage = useScanManageAccess(platform?.user.id);
  const csrf = useMemo(createCsrfHolder, []);
  // One claims for sign-in and the door after it: a badge still held stays out of the door.
  const claims = useRef<ClaimsSlot>({ claims: null }).current;
  useEffect(() => () => claims.claims?.dispose(), [claims]);
  const params = new URLSearchParams(location.search);
  const orgId = params.get('orgId');
  const eventId = params.get('eventId');
  const setupId = params.get('setupId');
  const [adminStart, setAdminStart] = useState(params.get('admin') === '1');
  // "Use pairing code" on the staff screen, or no staff access for this sign-in.
  const [staffOff, setStaffOff] = useState(false);
  const staffAutoStarted = useRef(false);
  const leaveStaff = useCallback(() => setStaffOff(true), []);
  const scope = useRef<z.infer<typeof ScanAdminScopeSchema> | undefined>(
    orgId && setupId
      ? {
          orgId,
          setupId,
          timeZone: params.get('timeZone') ?? DEFAULT_TIME_ZONE,
          ...(eventId ? { eventId } : {}),
          ...(params.get('templateIds')
            ? { templateIds: params.get('templateIds')?.split(',') }
            : {}),
        }
      : undefined,
  );
  const refresh = useRef<() => Promise<void>>(async () => {});
  const api = useMemo(
    () =>
      createLazyScanApi({
        csrf: csrf.get,
        scope: () => scope.current,
        refreshConfig: () => refresh.current(),
        type: () => watch.type,
        typeChanged: requestTypeCheck,
      }),
    [csrf],
  );
  const [machine, setMachine] = useState<ScanState | null>(null);
  const session = useScanSession(api, csrf, machine);
  refresh.current = session.refetch;
  const { refetch } = session;
  const exitKiosk = useCallback(() => void refetch(), [refetch]);
  useDeviceReport(api, session.session, session.refetch);
  const unknownType = useTypeWatch(
    api,
    session.session,
    session.phase === 'error',
    session.refetch,
  );
  useWindowEdge(session.session?.workspace?.session.window, session.refetch);
  const [preview, setPreview] = useState<{
    code: string;
    scannerName: string;
    sessionName: string | null;
    orgName: string;
    mode: 'live' | 'test';
  } | null>(null);
  const [error, setError] = useState('');
  const [failedCode, setFailedCode] = useState('');
  const [busy, setBusy] = useState(false);
  const screenBeat = useCallback(() => api.screenBeat(), [api]);
  const previewPair = useCallback(
    (code: string) => {
      setBusy(true);
      setError('');
      void api
        .pairPreview(code)
        .then(
          (data) => setPreview({ code, ...data }),
          (e) => {
            setFailedCode(code);
            setError(errorMessage(e));
          },
        )
        .finally(() => setBusy(false));
    },
    [api],
  );
  const pairTaken = useRef<string | null>(null);
  useEffect(() => {
    if (session.pairCode && pairTaken.current !== session.pairCode) {
      pairTaken.current = session.pairCode;
      previewPair(session.pairCode);
    }
  }, [session.pairCode, previewPair]);
  if (unknownType) return unknownType;
  if (session.phase === 'ready' && session.session && !preview && !adminStart) {
    if (session.session.workspace && session.session.workspace.session.status !== 'active')
      return (
        <ScanShell
          branding={session.session.branding}
          cardMode="boot"
          card={
            <Stage
              kind={session.session.workspace.session.status === 'paused' ? 'paused' : 'ended'}
              testId="scan-session-state"
              title={
                session.session.workspace.session.status === 'paused'
                  ? UI_COPY.paused
                  : SESSION_ENDED_COPY.title
              }
              line={
                session.session.workspace.session.status === 'paused'
                  ? pausedLine(session.session.pausedBy)
                  : SESSION_ENDED_COPY.line
              }
              {...(session.session.workspace.session.status !== 'paused' && canManage
                ? {
                    action: (
                      <button
                        className={buttonVariants()}
                        type="button"
                        onClick={() => setAdminStart(true)}
                      >
                        {UI_COPY.chooseEvent}
                      </button>
                    ),
                  }
                : {})}
            />
          }
        />
      );
    if (isKioskDevice(session.session))
      return (
        <Suspense fallback={null}>
          <KioskBoot session={session.session} api={api} onExit={exitKiosk} />
        </Suspense>
      );
    if (!isStaffDeviceRole(session.session.scanner?.deviceRole) && session.session.scanner !== null)
      return (
        <LiveScreen session={session.session} refetch={session.refetch} heartbeat={screenBeat} />
      );
    if (session.session.state === 'staff_required')
      return (
        <Suspense fallback={<ScanShell branding={session.session.branding} cardMode="boot" />}>
          <StaffSignIn
            session={session.session}
            api={api}
            refetch={session.refetch}
            claims={claims}
          />
        </Suspense>
      );
    if (needsPinReset(session.session))
      return (
        <ScanShell
          branding={session.session.branding}
          cardMode="boot"
          card={
            <Suspense fallback={null}>
              <StaffPinReset session={session.session} api={api} refetch={session.refetch} />
            </Suspense>
          }
        />
      );
    if (session.session.state === 'unassigned')
      return (
        <ScanShell
          branding={session.session.branding}
          cardMode="boot"
          card={
            <Stage
              kind="plain"
              title="Not set up"
              line="Assign templates in Scanning."
              action={
                <button
                  className={buttonVariants()}
                  type="button"
                  onClick={() => void session.refetch()}
                >
                  Try again
                </button>
              }
            />
          }
        />
      );
    const hours = session.session.workspace?.session.window;
    if (hours && !hours.open)
      return (
        <ScanShell
          branding={session.session.branding}
          cardMode="boot"
          card={
            <Suspense fallback={null}>
              <ClosedCard session={session.session} api={api} refetch={session.refetch} />
            </Suspense>
          }
        />
      );
    return (
      <Paired
        key={session.session.scanner?.id ?? 'admin'}
        session={session.session}
        api={api}
        refetch={session.refetch}
        claims={claims}
        onMachine={setMachine}
      />
    );
  }
  const card = preview ? (
    <PairConfirm
      scannerName={preview.scannerName}
      sessionName={preview.sessionName}
      orgName={preview.orgName}
      mode={preview.mode}
      busy={busy}
      error={error}
      onCancel={() => setPreview(null)}
      onPair={() => {
        setBusy(true);
        void session
          .pair(preview.code)
          .then(
            () => setPreview(null),
            (e) => setError(errorMessage(e)),
          )
          .finally(() => setBusy(false));
      }}
    />
  ) : adminStart && platform ? (
    <AdminStart
      userId={platform.user.id}
      onCancel={() => {
        setAdminStart(false);
        history.replaceState(null, '', '/scan');
      }}
      onScope={(chosen) => {
        const query = new URLSearchParams({ orgId: chosen.orgId, timeZone: chosen.timeZone });
        if (chosen.setupId) query.set('setupId', chosen.setupId);
        location.assign(`/scan?${query}`);
      }}
    />
  ) : session.phase === 'loading' ? (
    <StageChecking />
  ) : session.ended ? (
    <Stage kind="ended" title={SESSION_ENDED_COPY.title} line={SESSION_ENDED_COPY.line} />
  ) : session.phase === 'error' ? (
    <Stage
      kind="offline"
      title={UI_COPY.offline}
      line={UI_COPY.waiting}
      onRetry={() => session.refetch()}
    />
  ) : session.phase === 'blocked' ? (
    <Stage
      kind="blocked"
      {...blockedCopy(session.block)}
      action={
        <button className={buttonVariants()} type="button" onClick={() => void session.refetch()}>
          {TRY_AGAIN_COPY}
        </button>
      }
    />
  ) : platform?.amr === 'oidc' && !staffOff ? (
    <StaffStart
      userId={platform.user.id}
      join={session.joinStaff}
      skipEmpty={canManage}
      autoStarted={staffAutoStarted}
      onCancel={leaveStaff}
      onUnavailable={leaveStaff}
    />
  ) : (
    <PairView
      onPair={previewPair}
      initialCode={failedCode}
      error={error}
      busy={busy}
      onAdmin={canManage ? () => setAdminStart(true) : undefined}
      adminWho={platform?.user.name ?? platform?.user.primaryEmail}
      hasPolarisSession={Boolean(platform)}
    />
  );
  return <ScanShell branding={session.session?.branding} cardMode="boot" card={card} />;
}

export function ScanApp() {
  return (
    <Suspense fallback={<ScanShell cardMode="boot" card={<StageChecking />} />}>
      <ScanBoot />
    </Suspense>
  );
}
