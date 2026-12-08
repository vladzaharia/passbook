import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Ban, FlaskConical, KeyRound, QrCode, RefreshCw, ScanQrCode, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScannerSetup } from '@/shared/contracts/scan-setups.ts';
import { SCAN_REPLACE_COPY } from '@/shared/copy/scan-replace.ts';
import { SCAN_SETTINGS_INVALID } from '@/shared/copy/scan-setup.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope, useResourceOrg } from '@/web/lib/org-filter.tsx';
import {
  Button,
  Callout,
  DetailNotFound,
  DropdownMenuItem,
  detailError,
  MetaLink,
  MoreMenu,
  PageHeader,
  SkeletonDetail,
  StatusPill,
  TwoPane,
} from '@/web/ui/index.ts';
import { ModePill } from '@/web/ui/layout/mode-pill.tsx';
import { RelTime, useNow } from '../../../ui/rel-time.tsx';
import { CustomerSheetButton } from '../customer/customer-sheet-button.tsx';
import { SCANNERS_POLL_MS, scannerQuery } from '../queries.ts';
import { useScanEvents } from '../scanner-api.ts';
import { acceptsText, scannerStatus } from './labels.ts';
import { setupOps } from './replace-api.ts';
import { ReplaceDialog, RestoreDialog } from './replace-dialogs.tsx';
import { DangerCard, DeviceCard, SettingsCard } from './scanner-cards.tsx';
import { GoLiveDialog, PairDialog, RevokeDialog, TokenDialog } from './scanner-dialogs.tsx';

type Dialog = 'pair' | 'revoke' | 'live' | 'token' | 'replace' | 'restore';

/** `/admin/scanning/scanners/$scannerId`: status up top, settings left, device and danger beside. */
export function ScannerPage({ scannerId }: { scannerId: string }) {
  const { hasExplicitOrg, requestedOrgId } = useOrgScope();
  return (
    <ScannerResource
      key={`${scannerId}:${hasExplicitOrg}:${requestedOrgId ?? ''}`}
      scannerId={scannerId}
    />
  );
}

function ScannerResource({ scannerId }: { scannerId: string }) {
  const scope = useOrgScope();
  const scanner = useQuery({
    ...scannerQuery(scannerId, SCANNERS_POLL_MS),
    refetchOnMount: 'always',
  });
  const s = scanner.data;
  const resourceScope = useResourceOrg(
    scanner.isFetchedAfterMount && !scanner.isError ? s?.orgId : undefined,
  );
  const crumbs = [{ label: 'Scanning', to: '/admin/scanning' }, { label: 'Scanner' }];
  const header = <PageHeader title="Scanner" breadcrumbs={crumbs} />;
  if (resourceScope === 'not-found') {
    return (
      <>
        {header}
        <DetailNotFound entity="scanner" to="/admin/scanning" back="scanning" />
      </>
    );
  }
  if (scanner.isError) {
    return detailError(scanner, {
      entity: 'scanner',
      to: '/admin/scanning',
      back: 'scanning',
      header,
    });
  }
  if (!s || resourceScope !== 'ready' || scope.orgId !== s.orgId) {
    return (
      <>
        {header}
        <SkeletonDetail label="Loading scanner" />
      </>
    );
  }
  const canManage = Boolean(scope.membership?.capabilities.includes('scanning:manage'));
  return (
    <ScannerDetail key={`${s.id}:${s.orgId}:${canManage}`} scanner={s} canManage={canManage} />
  );
}

function ScannerDetail({ scanner: s, canManage }: { scanner: ScannerSetup; canManage: boolean }) {
  const navigate = useNavigate();
  const mode = useMode();
  const sessionId = s.sessionId;
  useEffect(() => {
    if (sessionId)
      void navigate({
        to: '/admin/scanning/sessions/$sessionId',
        params: { sessionId },
        search: { deviceId: s.id },
        replace: true,
      });
  }, [sessionId, s.id, navigate]);
  const events = useScanEvents(s.orgId, s.accepts !== null && s.mode === mode);
  const now = useNow();
  const zone = useOrgTimeZone(s.orgId);
  const [dialog, setDialog] = useState<Dialog>();
  const crumbs = [{ label: 'Scanning', to: '/admin/scanning' }, { label: s.name }];
  const revoked = s.status === 'revoked';
  const eventId = s.accepts && 'eventId' in s.accepts ? s.accepts.eventId : undefined;
  const eventName = events.data?.items.find((e) => e.id === eventId && e.orgId === s.orgId)?.name;
  const close = () => setDialog(undefined);
  // A kiosk is replaced from its own page, which keeps the kiosk settings.
  const movable = !s.adminSession && s.kind !== 'terminal' && s.deviceRole !== 'kiosk';
  const pair = (
    <Button
      variant={s.status === 'paired' ? 'outline' : 'primary'}
      iconStart={<QrCode aria-hidden />}
      onClick={() => setDialog('pair')}
    >
      {s.status === 'paired' ? 'Pair again' : 'Pair'}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={s.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <StatusPill status={scannerStatus(s)} />
            <ModePill mode={s.mode} />
            <span>
              Last seen{' '}
              {s.lastSeenAt === null ? (
                'never'
              ) : (
                <RelTime at={s.lastSeenAt} now={now} zone={zone} />
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {eventId ? <ENTITY.event.icon aria-hidden className="size-4" /> : null}
              {acceptsText(s, eventName)}
            </span>
            <MetaLink
              to="/admin/scanning"
              search={{ tab: 'activity', scannerId: s.id }}
              icon={ScanQrCode}
            >
              View scans
            </MetaLink>
          </>
        }
        actions={
          canManage ? (
            <>
              {s.deviceRole === 'customer' && !revoked ? (
                <CustomerSheetButton
                  at={{ level: 'setup', deviceId: s.id }}
                  name={s.name}
                  stored={s.settings.display}
                  revision={s.revision}
                />
              ) : null}
              {revoked || !movable ? null : pair}
              {revoked && movable ? (
                <Button
                  variant="primary"
                  iconStart={<Undo2 aria-hidden />}
                  onClick={() => setDialog('restore')}
                >
                  {SCAN_REPLACE_COPY.restore}
                </Button>
              ) : null}
              {s.mode === 'test' && !revoked ? (
                <Button
                  variant="outline"
                  iconStart={<FlaskConical aria-hidden />}
                  onClick={() => setDialog('live')}
                >
                  Go live
                </Button>
              ) : null}
              <MoreMenu>
                {s.kind === 'terminal' && !revoked ? (
                  <DropdownMenuItem onSelect={() => setDialog('token')}>
                    <KeyRound aria-hidden />
                    Replace token
                  </DropdownMenuItem>
                ) : null}
                {s.status === 'paired' && movable ? (
                  <DropdownMenuItem onSelect={() => setDialog('replace')}>
                    <RefreshCw aria-hidden />
                    {SCAN_REPLACE_COPY.action}
                  </DropdownMenuItem>
                ) : null}
                {revoked ? null : (
                  <DropdownMenuItem destructive onSelect={() => setDialog('revoke')}>
                    <Ban aria-hidden />
                    Revoke
                  </DropdownMenuItem>
                )}
              </MoreMenu>
            </>
          ) : undefined
        }
      />
      <TwoPane
        aside={
          <>
            <DeviceCard scanner={s} now={now} zone={zone} />
            {!canManage || revoked ? null : <DangerCard onRevoke={() => setDialog('revoke')} />}
          </>
        }
      >
        {s.settingsInvalid ? <Callout tone="warning">{SCAN_SETTINGS_INVALID}</Callout> : null}
        {canManage && s.mode !== mode ? (
          <Callout tone="info">
            Switch to {s.mode === 'test' ? 'Test' : 'Live'} mode to edit scanner settings.
          </Callout>
        ) : null}
        <SettingsCard
          key={`${s.id}:${s.status}:${mode}`}
          scanner={s}
          canManage={canManage && s.mode === mode}
        />
      </TwoPane>
      {dialog === 'pair' ? <PairDialog scanner={s} onClose={close} /> : null}
      {dialog === 'revoke' ? <RevokeDialog scanner={s} onClose={close} /> : null}
      {dialog === 'live' ? <GoLiveDialog scanner={s} onClose={close} /> : null}
      {dialog === 'replace' ? (
        <ReplaceDialog scanner={s} ops={setupOps(s)} onClose={close} />
      ) : null}
      {dialog === 'restore' ? <RestoreDialog scanner={s} onClose={close} /> : null}
      {dialog === 'token' ? <TokenDialog scanner={s} onClose={close} /> : null}
    </>
  );
}
