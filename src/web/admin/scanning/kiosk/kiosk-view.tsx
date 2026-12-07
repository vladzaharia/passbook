import { RefreshCw, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import type {
  ScanningDevice,
  ScanningSessionDetailSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useMode } from '@/web/lib/mode.ts';
import { Button, PageHeader, TwoPane } from '@/web/ui/index.ts';
import { LessonButton } from '@/web/ui/lesson/index.ts';
import { useEntitled } from '../plan-gate.ts';
import { canReplace, canRestore, useDeviceMove } from '../sessions/device-replace.tsx';
import { KioskActions } from './kiosk-actions.tsx';
import { useKioskIntent, useKioskStatus } from './kiosk-api.ts';
import { KioskStatusPill } from './kiosk-chip.tsx';
import { KioskCounts } from './kiosk-counts.tsx';
import { KioskFacts } from './kiosk-facts.tsx';
import { KioskIncluded } from './kiosk-included.tsx';
import { KioskMirror } from './kiosk-mirror.tsx';
import { KioskReading } from './kiosk-reading.tsx';
import { KioskSettings } from './kiosk-settings.tsx';
import { KioskSettingsDialog } from './kiosk-settings-dialog.tsx';
import { batteryText, kioskSettings } from './kiosk-state.ts';
import { useKioskState } from './kiosk-use-state.ts';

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
  const mode = useMode();
  const entitled = useEntitled(session.orgId, 'scanning.selfCheckIn');
  const zone = useOrgTimeZone(session.orgId);
  const stopped = session.status === 'ended';
  const reachable = device.paired && !device.revoked && !stopped;
  const status = useKioskStatus(session.id, device.id, entitled && reachable);
  const intent = useKioskIntent(session.id, device.id);
  const [editing, setEditing] = useState(false);
  const move = useDeviceMove(session);
  const moves = canManage ? (
    <>
      {canRestore(device) ? (
        <Button iconStart={<Undo2 aria-hidden />} onClick={() => move.start('restore', device)}>
          {COPY.restore}
        </Button>
      ) : null}
      {canReplace(device) ? (
        <Button
          variant="outline"
          iconStart={<RefreshCw aria-hidden />}
          onClick={() => move.start('replace', device)}
        >
          {COPY.action}
        </Button>
      ) : null}
      {move.dialog}
    </>
  ) : null;
  const crumbs = [
    { label: 'Scanning', to: '/admin/scanning' },
    { label: session.name },
    { label: device.name },
  ];
  const { key, paused, now, stale } = useKioskState(session.id, device, status.data, stopped);
  if (!entitled) {
    // An admin can always stop a kiosk; resuming and reloading need the plan.
    return (
      <>
        <PageHeader
          title={device.name}
          breadcrumbs={crumbs}
          meta={intent?.paused ? <KioskStatusPill state="paused" /> : null}
          actions={
            <>
              <KioskActions
                sessionId={session.id}
                deviceId={device.id}
                name={device.name}
                paused={intent?.paused ?? false}
                canManage={canManage}
                reachable={reachable}
                gated
              />
              {moves}
            </>
          }
        />
        <KioskIncluded orgId={session.orgId} />
      </>
    );
  }
  const screen = status.data?.screen;
  const settings = kioskSettings(device);
  const battery = batteryText(status.data?.battery);
  return (
    <>
      <PageHeader
        title={device.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <KioskStatusPill state={key} />
            {battery ? (
              <span className="text-sm text-fg-muted">
                <KioskReading text={battery} stale={stale} />
              </span>
            ) : null}
            {status.notUpdating ? (
              <span role="status" className="text-sm text-fg-muted">
                Not updating
              </span>
            ) : null}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'test' ? (
              <LessonButton lessonId="open-the-lobby" context={{ deviceId: device.id }} />
            ) : null}
            <KioskActions
              sessionId={session.id}
              deviceId={device.id}
              name={device.name}
              paused={paused}
              canManage={canManage}
              reachable={reachable}
              online={device.online}
            />
            {moves}
          </div>
        }
      />
      <TwoPane
        aside={
          <div className="grid min-w-0 gap-6">
            <KioskFacts device={device} status={status.data} stale={stale} now={now} zone={zone} />
          </div>
        }
      >
        <div className="grid min-w-0 gap-6">
          <KioskMirror state={key} screen={screen} />
          <KioskCounts today={status.data?.today} timeZone={session.timeZone} />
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
