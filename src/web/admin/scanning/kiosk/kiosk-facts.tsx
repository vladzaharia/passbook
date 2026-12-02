import { BatteryCharging, BatteryMedium } from 'lucide-react';
import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { formatCount } from '@/web/lib/format.ts';
import { Card, CardBody, CardHeader, KeyValue } from '@/web/ui/index.ts';
import { RelTime, useNow } from '../../../ui/rel-time.tsx';
import { batteryText } from './kiosk-state.ts';

const CAMERA = { unknown: null, available: 'Available', unavailable: 'Unavailable' } as const;

/** Help calls, lookup misses and what the device reports about itself. */
export function KioskFacts({
  device,
  status,
}: {
  device: ScanningDevice;
  status: KioskStatus | undefined;
}) {
  const now = useNow();
  const battery = batteryText(status?.battery);
  const Battery = status?.battery?.charging ? BatteryCharging : BatteryMedium;
  return (
    <>
      <Card>
        <CardHeader title="Help today" />
        <CardBody>
          <KeyValue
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
          <KeyValue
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
          <KeyValue
            items={[
              {
                label: 'Battery',
                value: battery ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Battery aria-hidden className="size-4 text-fg-muted" />
                    {battery}
                  </span>
                ) : null,
              },
              { label: 'Camera', value: status?.camera ? CAMERA[status.camera] : null },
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
