import { Link } from '@tanstack/react-router';
import { BatteryMedium, Tablet } from 'lucide-react';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { Badge, Button, Card, CardBody } from '@/web/ui/index.ts';
import { RelTime } from '../../../ui/rel-time.tsx';
import { DeviceTypeStatus } from '../sessions/device-type-status.tsx';
import { useKioskStatus } from './kiosk-api.ts';
import { KioskStatusPill } from './kiosk-chip.tsx';
import { KioskReading } from './kiosk-reading.tsx';
import { batteryText } from './kiosk-state.ts';
import { useKioskState } from './kiosk-use-state.ts';

/**
 * A kiosk in the session's device list: state, battery and last seen; the page opens from here.
 * Its status is read once and again on window focus; only the device page polls.
 */
export function KioskDeviceCard({
  device,
  orgId,
  sessionId,
  stopped = false,
  canManage,
}: {
  device: ScanningDevice;
  orgId: string;
  sessionId: string;
  stopped?: boolean;
  canManage: boolean;
}) {
  const live = device.paired && !device.revoked && !stopped;
  const status = useKioskStatus(sessionId, device.id, live, false);
  const state = useKioskState(sessionId, device, status.data, stopped);
  const battery = batteryText(status.data?.battery);
  const zone = useOrgTimeZone(orgId);
  return (
    <Card
      className={`min-w-0 overflow-hidden ${device.revoked ? 'opacity-60' : ''}`}
      data-testid="session-device"
    >
      <CardBody className="grid h-full min-w-0 grid-cols-1 gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="shrink-0 rounded-lg border border-border bg-surface-sunken p-3">
            <Tablet aria-hidden className="size-6 text-fg-muted" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold text-fg-strong">{device.name}</h3>
            <p className="text-xs text-fg-muted">{SCAN_HELP_COPY.kind.kiosk}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <KioskStatusPill state={state.key} />
          {battery ? (
            <Badge>
              <BatteryMedium aria-hidden className="size-3.5" />
              <KioskReading text={battery} stale={state.stale} />
            </Badge>
          ) : null}
        </div>
        {device.lastSeenAt && device.paired ? (
          <p className="text-xs text-fg-muted">
            Last seen <RelTime at={device.lastSeenAt} now={state.now} zone={zone} />
          </p>
        ) : null}
        <DeviceTypeStatus device={device} zone={zone} />
        <Button variant="outline" size="sm" asChild>
          <Link
            to="/admin/o/$orgId/scanning/sessions/$sessionId/devices/$deviceId"
            params={{ orgId, sessionId, deviceId: device.id }}
          >
            {canManage ? 'Manage kiosk' : 'View kiosk'}
          </Link>
        </Button>
      </CardBody>
    </Card>
  );
}
