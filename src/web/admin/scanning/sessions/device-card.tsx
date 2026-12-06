import { Settings2, SlidersHorizontal } from 'lucide-react';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { DEVICE_KIND_LABELS, SCAN_SURFACE_LABELS } from '@/shared/scan-surfaces.ts';
import { Badge, Button, Card, CardBody, StatusPill } from '@/web/ui/index.ts';
import { RelTime, useNow } from '../../../ui/rel-time.tsx';
import { DeviceKindMark } from '../device-kind-mark.tsx';
import { DeviceTypeStatus } from './device-type-status.tsx';
import { SURFACE_ICON } from './surface-picker.tsx';

export function DeviceCard({
  device,
  stopped = false,
  canManage,
  ownerName,
  zone,
  onConfigure,
}: {
  device: ScanningDevice;
  /** The session ended: its devices no longer scan, whatever they last reported. */
  stopped?: boolean;
  canManage: boolean;
  /** Who a Personal device belongs to. */
  ownerName?: string;
  /** Times read in this org's zone. */
  zone?: string;
  onConfigure: () => void;
}) {
  const Icon =
    SURFACE_ICON[
      device.effectiveSurface ?? (device.deviceRole === 'monitor' ? 'desk' : 'customer')
    ];
  const now = useNow();
  const overrides = Object.keys(device.overrides).length;
  return (
    <Card
      className={`min-w-0 overflow-hidden ${device.revoked ? 'opacity-60' : ''}`}
      data-testid="session-device"
    >
      <CardBody className="grid h-full min-w-0 grid-cols-1 gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="shrink-0 rounded-lg border border-border bg-surface-sunken p-3">
            <Icon aria-hidden className="size-6 text-fg-muted" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold text-fg-strong">{device.name}</h3>
            <p className="text-xs text-fg-muted">
              {device.effectiveSurface
                ? SCAN_SURFACE_LABELS[device.effectiveSurface]
                : DEVICE_KIND_LABELS[device.deviceRole]}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusPill
            status={
              device.revoked
                ? 'revoked'
                : stopped && device.paired
                  ? 'stopped'
                  : device.online
                    ? 'online'
                    : device.paired
                      ? 'offline'
                      : 'not_paired'
            }
            tone={
              device.revoked
                ? 'danger'
                : stopped && device.paired
                  ? 'neutral'
                  : device.online
                    ? 'success'
                    : device.paired
                      ? 'neutral'
                      : 'warning'
            }
          >
            {device.revoked
              ? 'Revoked'
              : stopped && device.paired
                ? 'Stopped'
                : device.online
                  ? 'Online'
                  : device.paired
                    ? 'Offline'
                    : 'Needs pairing'}
          </StatusPill>
          <Badge>
            <DeviceKindMark kind={device.deviceRole} size={14} />
            {SCAN_HELP_COPY.kind[device.deviceRole]}
          </Badge>
          {device.deviceRole === 'scan' ? (
            <Badge>
              {device.ownership === 'personal'
                ? `${SCAN_HELP_COPY.ownership.personal} · ${ownerName ?? ''}`.replace(/ · $/, '')
                : SCAN_HELP_COPY.ownership.shared}
            </Badge>
          ) : null}
          {device.signIn === 'admin' ? (
            <Badge>Admin · {device.adminName ?? 'Administrator'}</Badge>
          ) : null}
        </div>
        {device.capabilities || device.lastSeenAt || overrides ? (
          <div className="grid min-w-0 gap-1 text-xs text-fg-muted">
            {device.capabilities ? (
              <p>
                {device.capabilities.width} × {device.capabilities.height}
                {device.capabilities.touch ? ' · Touch' : ''}
              </p>
            ) : null}
            {device.lastSeenAt ? (
              <p>
                Last seen <RelTime at={device.lastSeenAt} now={now} zone={zone} />
              </p>
            ) : null}
            {overrides ? (
              <p className="inline-flex items-center gap-1">
                <SlidersHorizontal className="size-3.5" aria-hidden />
                {`${overrides} device override${overrides === 1 ? '' : 's'}`}
              </p>
            ) : null}
          </div>
        ) : null}
        <DeviceTypeStatus device={device} zone={zone} />
        <Button
          variant="outline"
          size="sm"
          iconStart={<Settings2 aria-hidden />}
          onClick={onConfigure}
        >
          {canManage ? 'Configure device' : 'View device'}
        </Button>
      </CardBody>
    </Card>
  );
}
