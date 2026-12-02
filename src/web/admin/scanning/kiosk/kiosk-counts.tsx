import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import { formatCount } from '@/web/lib/format.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';

const PATHS = [
  ['pass', 'Pass'],
  ['findMe', 'Find me'],
  ['code', 'Code'],
  ['walkIn', 'Walk-in'],
  ['leaving', 'Leaving'],
] as const;

/** Today's check-ins by path, counted by the server in the session's zone, which the label names. */
export function KioskCounts({
  today,
  timeZone,
}: {
  today: KioskStatus['today'] | undefined;
  timeZone: string;
}) {
  return (
    <Card>
      <CardHeader title={`Today · ${zoneLabel(timeZone)}`} />
      <CardBody>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
          {PATHS.map(([key, label]) => (
            <div key={key} className="min-w-0">
              <dt className="text-xs text-fg-muted">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-fg-strong">
                {today ? formatCount(today[key]) : '—'}
              </dd>
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  );
}
