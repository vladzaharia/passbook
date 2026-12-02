import { useState } from 'react';
import type { z } from 'zod';
import type {
  ScanningDevice,
  ScanningSessionDetailSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { IncludedGate } from '@/web/ui/included-gate.tsx';
import { PageHeader, TwoPane } from '@/web/ui/index.ts';
import { useEntitled } from '../plan-gate.ts';
import { KioskActions } from './kiosk-actions.tsx';
import { useKioskStatus } from './kiosk-api.ts';
import { KioskStatusPill } from './kiosk-chip.tsx';
import { KioskCounts } from './kiosk-counts.tsx';
import { KioskFacts } from './kiosk-facts.tsx';
import { KioskMirror } from './kiosk-mirror.tsx';
import { KioskSettings } from './kiosk-settings.tsx';
import { KioskSettingsDialog } from './kiosk-settings-dialog.tsx';
import { batteryText, kioskChipKey, kioskSettings } from './kiosk-state.ts';

type Session = z.infer<typeof ScanningSessionDetailSchema>;

/** One kiosk on a session: state, the live screen name, today's counts and its settings. */
export function KioskView({
  session,
  device,
  canManage,
}: {
  session: Session;
  device: ScanningDevice;
  canManage: boolean;
}) {
  const entitled = useEntitled(session.orgId, 'scanning.selfCheckIn');
  const stopped = session.status === 'ended';
  const reachable = device.paired && !device.revoked && !stopped;
  const status = useKioskStatus(session.id, device.id, entitled && reachable);
  const timeZone = useOrgTimeZone(session.orgId);
  const [editing, setEditing] = useState(false);
  const crumbs = [
    { label: 'Scanning', to: '/admin/scanning' },
    { label: session.name },
    { label: device.name },
  ];
  if (!entitled) {
    return (
      <>
        <PageHeader title={device.name} breadcrumbs={crumbs} />
        <IncludedGate feature="scanning.selfCheckIn" orgId={session.orgId} />
      </>
    );
  }
  const screen = status.data?.screen;
  const key = kioskChipKey(device, screen, stopped);
  const settings = kioskSettings(device);
  const battery = batteryText(status.data?.battery);
  const showing = key === 'online' || key === 'paused' || key === 'closed';
  return (
    <>
      <PageHeader
        title={device.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <KioskStatusPill device={device} screen={screen} stopped={stopped} />
            {battery ? <span className="text-sm text-fg-muted">{battery}</span> : null}
          </>
        }
        actions={
          <KioskActions
            sessionId={session.id}
            deviceId={device.id}
            name={device.name}
            paused={key === 'paused'}
            canManage={canManage}
            reachable={reachable}
          />
        }
      />
      <TwoPane
        aside={
          <div className="grid min-w-0 gap-6">
            <KioskFacts device={device} status={status.data} />
          </div>
        }
      >
        <div className="grid min-w-0 gap-6">
          <KioskMirror screen={screen} live={showing} />
          <KioskCounts today={status.data?.today} timeZone={timeZone} />
          <KioskSettings
            settings={settings}
            onEdit={canManage ? () => setEditing(true) : undefined}
          />
        </div>
      </TwoPane>
      {settings ? (
        <KioskSettingsDialog
          sessionId={session.id}
          device={device}
          settings={settings}
          open={editing}
          onOpenChange={setEditing}
        />
      ) : null}
    </>
  );
}
