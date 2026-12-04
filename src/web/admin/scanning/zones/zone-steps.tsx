import { Clock, DoorOpen, Layers, MapPin, Users } from 'lucide-react';
import type { ScanZone } from '@/shared/contracts/scan-access.ts';
import { formatCount } from '@/web/lib/format.ts';
import { zoneOptions } from '@/web/lib/timezones.ts';
import { FormField, Input, Select, type WizardReviewSection } from '@/web/ui/index.ts';
import { OccupancyFields } from './occupancy-fields.tsx';
import { ROOT, SESSION_CLOCK, withName, type ZoneDraft } from './zone-draft.ts';
import { MAX_DEPTH, zoneNodes } from './zone-tree.ts';

type Errors = Record<string, string | undefined>;
type SetDraft = (next: ZoneDraft) => void;

/** Zones a zone may sit inside: not itself or below it, and with room for what hangs under it. */
function parentOptions(zones: readonly ScanZone[], zone: ScanZone | undefined) {
  const nodes = zoneNodes(zones);
  const own = zone ? nodes.findIndex((n) => n.zone.id === zone.id) : -1;
  const self = own >= 0 ? nodes[own] : undefined;
  let height = 0;
  const blocked = new Set<string>(zone ? [zone.id] : []);
  if (self) {
    for (const n of nodes.slice(own + 1)) {
      if (n.level <= self.level) break;
      blocked.add(n.zone.id);
      height = Math.max(height, n.level - self.level);
    }
  }
  return nodes
    .filter((n) => !blocked.has(n.zone.id))
    .map((n) => ({
      value: n.zone.id,
      label: `${'– '.repeat(n.level - 1)}${n.zone.name}`,
      disabled: n.level + height > MAX_DEPTH,
    }));
}

/** Name, key, where it sits and, for a top zone, its clock. */
export function StepZone({
  draft,
  set,
  zones,
  zone,
  root,
  errors,
  onEdit,
}: {
  draft: ZoneDraft;
  set: SetDraft;
  zones: readonly ScanZone[];
  zone: ScanZone | undefined;
  root: boolean;
  errors: Errors;
  onEdit: (field: string) => void;
}) {
  return (
    <>
      <FormField label="Name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            autoComplete="off"
            maxLength={40}
            placeholder="Pool"
            value={draft.name}
            onChange={(e) => set(withName(draft, e.target.value))}
          />
        )}
      </FormField>
      <FormField label="Key" required={!zone} error={errors.key}>
        {(p) => (
          <Input
            {...p}
            className="font-mono"
            autoComplete="off"
            maxLength={40}
            readOnly={!!zone}
            value={draft.key}
            onChange={(e) => set({ ...draft, key: e.target.value, keyEdited: true })}
          />
        )}
      </FormField>
      <FormField label="Inside" error={errors.parentId}>
        {(p) => (
          <Select
            {...p}
            value={draft.parentId}
            options={[{ value: ROOT, label: 'None' }, ...parentOptions(zones, zone)]}
            onValueChange={(parentId) => {
              onEdit('parentId');
              set({ ...draft, parentId });
            }}
          />
        )}
      </FormField>
      {root ? (
        <FormField label="Time zone" error={errors.timeZone}>
          {(p) => (
            <Select
              {...p}
              value={draft.timeZone}
              options={[{ value: SESSION_CLOCK, label: 'Organization’s clock' }, ...zoneOptions()]}
              onValueChange={(timeZone) => {
                onEdit('timeZone');
                set({ ...draft, timeZone });
              }}
            />
          )}
        </FormField>
      ) : null}
    </>
  );
}

/** Tracking and the limits that need it. */
export function StepOccupancy({
  draft,
  set,
  zone,
  errors,
}: {
  draft: ZoneDraft;
  set: SetDraft;
  zone: ScanZone | undefined;
  errors: Errors;
}) {
  return <OccupancyFields draft={draft} set={set} errors={errors} inNow={zone?.inNow ?? null} />;
}

const minutes = (n: number) => `${n} min`;

/** The rail's value for each step. */
export function zoneStepSummary(
  draft: ZoneDraft,
  zones: readonly ScanZone[],
  root: boolean,
  id: 'zone' | 'occupancy',
): string | undefined {
  if (id === 'occupancy') {
    if (!draft.track) return 'Off';
    return draft.capacity === null ? 'No cap' : `Cap ${formatCount(draft.capacity)}`;
  }
  const name = draft.name.trim();
  if (!name) return undefined;
  const parent = root ? undefined : zones.find((z) => z.id === draft.parentId)?.name;
  return parent ? `${name} in ${parent}` : name;
}

/** What the zone will be, by step. */
export function zoneSummary(
  draft: ZoneDraft,
  zones: readonly ScanZone[],
  root: boolean,
): WizardReviewSection<'zone' | 'occupancy'>[] {
  const parent = zones.find((z) => z.id === draft.parentId)?.name;
  const clock = zoneOptions().find((o) => o.value === draft.timeZone)?.label;
  const stay = draft.maxStayMinutes === null ? [] : [`Max stay ${minutes(draft.maxStayMinutes)}`];
  return [
    {
      id: 'zone',
      title: 'Zone',
      rows: [
        { icon: MapPin, title: draft.name.trim(), line: draft.key },
        {
          icon: Layers,
          title: root ? 'Top zone' : (parent ?? ''),
          line: root ? 'Inside nothing' : 'Inside',
        },
        ...(root
          ? [
              {
                icon: Clock,
                title: draft.timeZone === SESSION_CLOCK ? 'Organization’s clock' : (clock ?? ''),
                line: 'Time zone',
              },
            ]
          : []),
      ],
    },
    {
      id: 'occupancy',
      title: 'Occupancy',
      rows: draft.track
        ? [
            {
              icon: Users,
              title:
                draft.capacity === null ? 'Tracked, no cap' : `Cap ${formatCount(draft.capacity)}`,
              line: [
                draft.enforce ? 'Tap out required' : 'Tap out optional',
                ...(draft.capacity === null
                  ? []
                  : [draft.hardLimit ? 'Full refuses' : 'Full warns']),
                ...stay,
                ...(draft.clearAt ? [`Clears at ${draft.clearAt}`] : []),
              ].join(' · '),
            },
          ]
        : [{ icon: Users, title: 'Not tracked' }],
    },
  ];
}

export const ZONE_CONSEQUENCES = [
  { icon: DoorOpen, text: 'Scanners can pick it at their next sync.' },
];
