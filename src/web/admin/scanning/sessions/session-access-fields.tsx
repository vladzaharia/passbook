import { ArrowLeftRight, LogIn, LogOut, ScanLine } from 'lucide-react';
import { useMode } from '@/web/lib/mode.ts';
import { Button, Callout, FormField, OptionTile, Select } from '@/web/ui/index.ts';
import { useScanEvents } from '../scanner-api.ts';
import type { ScannerDraft } from '../scanners/scanner-draft.ts';
import { ZonePicker } from '../zones/zone-picker.tsx';
import { useZones } from '../zones/zones-api.ts';
import { eventsOnly, type SessionDraft, trackingGap } from './draft.ts';

const DIRECTIONS = [
  { value: 'pass', label: 'Pass rules', description: 'The pass decides.', icon: ScanLine },
  { value: 'in', label: 'In', description: undefined, icon: LogIn },
  { value: 'out', label: 'Out', description: undefined, icon: LogOut },
  {
    value: 'both',
    label: 'Both',
    description: 'Auto: in if they’re out, out if they’re in.',
    icon: ArrowLeftRight,
  },
] as const;

/** Zones and direction: what the session's doors do with a scan. */
export function SessionAccessFields({
  draft,
  set,
}: {
  draft: SessionDraft;
  set: (patch: Partial<SessionDraft>) => void;
}) {
  const mode = useMode();
  const zones = useZones(draft.orgId || undefined, false, mode === 'test' && Boolean(draft.orgId));
  const event = eventsOnly(draft);
  const events = useScanEvents(draft.orgId || undefined, Boolean(draft.orgId));
  const gap = trackingGap(draft, events.data?.items ?? []);
  return (
    <div className="grid gap-6">
      {draft.zoneIds ? (
        <ZonePicker
          orgId={draft.orgId}
          label="Zones"
          value={event ? [] : draft.zoneIds}
          disabled={event}
          {...(event ? { help: 'Zones do not apply to events' } : {})}
          onChange={(zoneIds) => set({ zoneIds })}
        />
      ) : null}
      {mode === 'test' ? (
        <FormField label="Profile history location">
          {(props) => (
            <Select
              {...props}
              value={draft.profileHistoryZoneId || 'off'}
              options={[
                { value: 'off', label: 'Off' },
                ...(zones.data ?? []).map((zone) => ({ value: zone.id, label: zone.name })),
                ...(draft.profileHistoryZoneId &&
                !zones.data?.some((zone) => zone.id === draft.profileHistoryZoneId)
                  ? [{ value: draft.profileHistoryZoneId, label: 'Unavailable location' }]
                  : []),
              ]}
              disabled={zones.isPending}
              onValueChange={(value) =>
                set({ profileHistoryZoneId: value === 'off' ? undefined : value })
              }
            />
          )}
        </FormField>
      ) : null}
      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-medium text-fg-strong">Direction</legend>
        <div className="grid gap-3 @[34rem]:grid-cols-2">
          {DIRECTIONS.map((d) => (
            <OptionTile
              key={d.value}
              name="session-direction"
              value={d.value}
              label={d.label}
              description={d.description}
              icon={d.icon}
              checked={draft.direction === d.value}
              onSelect={(direction) => set({ direction: direction as ScannerDraft['direction'] })}
            />
          ))}
        </div>
        {gap ? (
          <Callout
            tone="warning"
            actionsAside
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={() => set({ checkIn: { ...draft.checkIn, mode: 'in_out' } })}
              >
                Track in / out
              </Button>
            }
          >
            {gap} does nothing unless the session tracks in / out.
          </Callout>
        ) : null}
      </fieldset>
    </div>
  );
}
