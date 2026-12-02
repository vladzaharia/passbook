import { BatteryCharging, BatteryMedium } from 'lucide-react';
import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { formatCount } from '@/web/lib/format.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { RelTime } from '../../../ui/rel-time.tsx';
import { KioskReading } from './kiosk-reading.tsx';
import { KioskRows } from './kiosk-rows.tsx';
import { batteryText } from './kiosk-state.ts';

const CAMERA = { unknown: null, available: 'Available', unavailable: 'Unavailable' } as const;

/** Help calls, lookup misses and what the device reports about itself, last reported when it is not live. */
export function KioskFacts({
  device,
  status,
  stale,
  now,
}: {
  device: ScanningDevice;
  status: KioskStatus | undefined;
  stale: boolean;
  now: number;
}) {
  const battery = batteryText(status?.battery);
  const Battery = status?.battery?.charging ? BatteryCharging : BatteryMedium;
  const at = status?.at;
  const camera = status?.camera ? CAMERA[status.camera] : null;
  return (
    <>
      <Card>
        <CardHeader title="Help today" />
        <CardBody>
          <KioskRows
            items={[
              { label: 'Opened', value: status ? formatCount(status.help.opened) : null },
              {
                label: 'Median answer',
                value: status?.help.medianAnswerS != null ? `${status.help.medianAnswerS} s` : null,
              },
            ]}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Lookups today" />
        <CardBody>
          <KioskRows
            items={[
              { label: 'Misses', value: status ? formatCount(status.misses.today) : null },
              {
                label: 'Lookup',
                value: status ? (status.misses.locked ? 'Locked' : 'Open') : null,
              },
            ]}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Device" />
        <CardBody>
          <KioskRows
            items={[
              {
                label: 'Battery',
                value: battery ? (
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <Battery aria-hidden className="size-4 text-fg-muted" />
                    <KioskReading text={battery} stale={stale} at={at} now={now} />
                  </span>
                ) : null,
              },
              {
                label: 'Camera',
                value: camera ? (
                  <KioskReading text={camera} stale={stale} at={at} now={now} />
                ) : null,
              },
              {
                label: 'Last seen',
                value: device.lastSeenAt ? <RelTime at={device.lastSeenAt} now={now} /> : null,
              },
            ]}
          />
        </CardBody>
      </Card>
    </>
  );
}
