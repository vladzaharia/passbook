import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import type { ScanAdminScopeSchema } from '../../shared/contracts/scan.ts';
import { SESSION_ENDED_COPY, TRY_AGAIN_COPY } from '../../shared/copy/scan-ended.ts';
import { errorMessage } from '../lib/errors.ts';
import { buttonVariants } from '../ui/button-variants.ts';
import { useAcceptedFeed } from './accepted/use-feed-source.ts';
import { createLazyScanApi } from './api/lazy-api.ts';
import { blockedCopy } from './boot/blocked-copy.ts';
import { KioskBootLazy } from './boot/kiosk-boot-lazy.tsx';
import { ReadyScreen } from './boot/ready-screen.tsx';
import { staffAccessQuery, staffAutoStartSuppressed } from './boot/staff-join.ts';
import { useDeviceReport } from './boot/use-device-report.ts';
import { usePlatformSession } from './boot/use-platform-session.ts';
import { useScanManageState } from './boot/use-scan-manage-access.ts';
import { createCsrfHolder, useScanSession } from './boot/use-scan-session.ts';
import { useWindowEdge } from './boot/use-window-edge.ts';
import type { ScanState } from './machine/types.ts';
import type { ClaimsSlot } from './platform/claims-slot.ts';
import { requestTypeCheck, watch } from './type-switch/state.ts';
import { useTypeWatch } from './type-switch/use-type-watch.ts';
import { ScanErrorCard } from './ui/scan-error-card.tsx';
import { ScanShell } from './ui/scan-shell.tsx';
import { Stage, StageChecking } from './ui/stage.tsx';

const PairView = lazy(() => import('./boot/pair-view.tsx').then((m) => ({ default: m.PairView })));
const PairConfirm = lazy(() =>
  import('./boot/pair-confirm.tsx').then((m) => ({ default: m.PairConfirm })),
);
const AdminStart = lazy(() =>
  import('./boot/admin-start.tsx').then((m) => ({ default: m.AdminStart })),
);
const StaffStart = lazy(() =>
  import('./boot/staff-scope.tsx').then((m) => ({ default: m.StaffStart })),
);
function ScanBoot() {
  const platform = usePlatformSession();
  const { canManage, settled: manageSettled } = useScanManageState(platform?.user.id);
  const oidc = platform?.amr === 'oidc';
  const staffAccess = useQuery({ ...staffAccessQuery(platform?.user.id ?? ''), enabled: oidc });
  const csrf = useMemo(createCsrfHolder, []);
  // One claims for sign-in and the door after it: a badge still held stays out of the door.
  const claims = useRef<ClaimsSlot>({ claims: null }).current;
  useEffect(() => () => claims.claims?.dispose(), [claims]);
  const params = new URLSearchParams(location.search);
  const orgId = params.get('orgId');
  const eventId = params.get('eventId');
  const setupId = params.get('setupId');
  const [adminStart, setAdminStart] = useState(params.get('admin') === '1');
  // 'auto': staff-only people start at once; 'sheet': a manager chose their events; 'pair': the pairing screen.
  const [staffView, setStaffView] = useState<'auto' | 'sheet' | 'pair'>('auto');
  const staffAutoStarted = useRef(false);
  const leavePairing = useCallback(() => setStaffView('pair'), []);
  const hasStaffLink = (staffAccess.data?.orgs.length ?? 0) > 0;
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
  useAcceptedFeed(api, session.session);
  const unknownType = useTypeWatch(
    api,
    session.session,
    session.phase === 'error',
    session.refetch,
    session.kiosk,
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
  if (session.kiosk && !session.session && !preview)
    return (
      <KioskBootLazy
        scannerId={session.kiosk.id}
        session={null}
        brand={session.kiosk.brand}
        api={api}
        onExit={exitKiosk}
      />
    );
  if (session.phase === 'ready' && session.session && !preview && !adminStart)
    return (
      <ReadyScreen
        session={session.session}
        api={api}
        claims={claims}
        canManage={canManage}
        onChoose={() => setAdminStart(true)}
        onMachine={setMachine}
        refetch={session.refetch}
        heartbeat={screenBeat}
        exitKiosk={exitKiosk}
      />
    );
  // A scanner that ended (revoked, expired, signed out) sends a Polaris ID sign-in back to its events.
  const endedScanner =
    session.phase === 'blocked' && (session.block === 'revoked' || session.block === 'signed_out');
  const staffEntry = oidc && (session.phase === 'unpaired' || (endedScanner && hasStaffLink));
  const staffChecking = oidc && endedScanner && staffAccess.isPending;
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
  ) : staffChecking || (staffEntry && platform && !manageSettled) ? (
    <StageChecking />
  ) : staffEntry && platform && (staffView === 'sheet' || (staffView === 'auto' && !canManage)) ? (
    <StaffStart
      userId={platform.user.id}
      join={session.joinStaff}
      autoStart={!canManage && session.phase === 'unpaired' && !staffAutoStartSuppressed()}
      autoStarted={staffAutoStarted}
      onCancel={leavePairing}
      onUnavailable={leavePairing}
    />
  ) : session.phase === 'loading' ? (
    <StageChecking />
  ) : session.ended ? (
    <Stage kind="ended" title={SESSION_ENDED_COPY.title} line={SESSION_ENDED_COPY.line} />
  ) : session.phase === 'error' ? (
    <div className="scan-stage">
      <ScanErrorCard
        slug="offline"
        onRetry={() => session.refetch()}
        onAction={(id) => {
          if (id !== 'scan') return false;
          void session.refetch();
          return true;
        }}
      />
    </div>
  ) : session.phase === 'blocked' && !staffEntry ? (
    <Stage
      kind="blocked"
      {...blockedCopy(session.block)}
      action={
        <button className={buttonVariants()} type="button" onClick={() => void session.refetch()}>
          {TRY_AGAIN_COPY}
        </button>
      }
    />
  ) : (
    <PairView
      onPair={previewPair}
      initialCode={failedCode}
      error={error}
      busy={busy}
      onAdmin={canManage ? () => setAdminStart(true) : undefined}
      onStaff={
        oidc && hasStaffLink && (canManage || staffView === 'pair')
          ? () => setStaffView('sheet')
          : undefined
      }
      adminWho={platform?.user.name ?? platform?.user.primaryEmail}
      hasPolarisSession={oidc}
    />
  );
  return (
    <ScanShell
      branding={session.session?.branding}
      cardMode="boot"
      cardDock={session.phase === 'error'}
      card={card}
    />
  );
}

export function ScanApp() {
  return (
    <Suspense fallback={<ScanShell cardMode="boot" card={<StageChecking />} />}>
      <ScanBoot />
    </Suspense>
  );
}
