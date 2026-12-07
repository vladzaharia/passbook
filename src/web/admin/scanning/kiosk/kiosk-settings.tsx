import { Pencil } from 'lucide-react';
import type { KioskDeviceSettings } from '@/shared/contracts/scan-kiosk.ts';
import { Button, Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { hoursSummary } from '../sessions/session-hours.ts';
import { KioskRows } from './kiosk-rows.tsx';
import { PATH_LABELS } from './kiosk-state.ts';

const hoursLines = (hours: KioskDeviceSettings['hours'], same: string) => {
  const lines = hoursSummary(hours);
  if (!hours) return same;
  return lines.length ? (
    <ul className="grid gap-0.5">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  ) : (
    'Always'
  );
};

/** The kiosk's own settings; Edit opens the same fields in a dialog. */
export function KioskSettings({
  settings,
  onEdit,
}: {
  settings: KioskDeviceSettings | null;
  /** Absent without `scanning:manage`: the control stays, disabled. */
  onEdit: (() => void) | undefined;
}) {
  const ways = settings ? PATH_LABELS.filter(([k]) => settings.entries[k]).map(([, l]) => l) : [];
  return (
    <Card>
      <CardHeader
        title="Settings"
        actions={
          <Button
            variant="ghost"
            size="sm"
            iconStart={<Pencil aria-hidden />}
            disabled={!onEdit || !settings}
            onClick={onEdit}
            data-tour="lobby-settings-edit"
          >
            Edit
          </Button>
        }
      />
      <CardBody>
        <KioskRows
          items={[
            { label: 'Ways in', value: settings ? ways.join(', ') || 'None' : null },
            {
              label: 'Hours',
              value: settings ? hoursLines(settings.hours, 'Session hours') : null,
            },
            {
              label: 'Staffed hours',
              value: settings ? hoursLines(settings.staffedHours, 'Same as hours') : null,
            },
            { label: 'Unstaffed help', value: settings?.help.unstaffedText || null },
            {
              label: 'Sound',
              value: settings ? (settings.sound ? 'On' : 'Off') : null,
            },
            {
              label: 'Idle reset',
              value: settings
                ? `Warn at ${settings.idle.warnS} s, reset at ${settings.idle.resetS} s`
                : null,
            },
          ]}
        />
      </CardBody>
    </Card>
  );
}
