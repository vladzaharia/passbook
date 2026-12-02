import {
  Building2,
  Clapperboard,
  Dumbbell,
  GraduationCap,
  Landmark,
  Laptop,
  type LucideIcon,
  SlidersHorizontal,
  Star,
  Stethoscope,
  Ticket,
} from 'lucide-react';
import type { KioskPreset } from '@/shared/contracts/scan-kiosk-admin.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import {
  Callout,
  FormField,
  Input,
  OptionTile,
  QueryFailed,
  SegmentedControl,
  Select,
  SwitchRow,
  WeekGrid,
} from '@/web/ui/index.ts';
import {
  type FindMeKind,
  KIOSK_NAME_MAX,
  type KioskDraft,
  type PresetChoice,
  withOwnHours,
} from './kiosk-draft.ts';
import { Titled } from './kiosk-titled.tsx';
import { hoursProblem } from './session-hours.ts';

type Set = (patch: Partial<KioskDraft>) => void;
type Errors = Partial<Record<string, string>>;

export const ENTRY_LABEL = {
  pass: 'Pass',
  findMe: 'Find me',
  code: 'Guest code',
  walkIn: 'New here',
  leaving: 'Leaving',
} as const;
export const KIND_LABEL: Record<FindMeKind, string> = {
  name_phone: 'Last name and phone',
  email: 'Email',
  member: 'Member number',
};
export const DIRECTION_LABEL = { in: 'In', both: 'In and out', out: 'Out' } as const;

const PRESET_ICON: Record<KioskPreset['id'], LucideIcon> = {
  gym_front_door: Dumbbell,
  office_lobby: Building2,
  event_entry: Ticket,
  museum: Landmark,
  coworking: Laptop,
  clinic: Stethoscope,
  club: Star,
  campus: GraduationCap,
  box_office: Clapperboard,
};

const flows = (entries: Partial<Record<keyof typeof ENTRY_LABEL, boolean>>) =>
  (Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[])
    .filter((k) => entries[k])
    .map((k) => ENTRY_LABEL[k]);

/** The ways in as small chips. */
function Ways({ labels }: { labels: readonly string[] }) {
  return (
    <span className="flex flex-wrap gap-1 pt-1">
      {labels.map((label) => (
        <span
          key={label}
          className="rounded-full border border-border bg-surface-sunken px-2 py-0.5 text-xs text-fg-muted"
        >
          {label}
        </span>
      ))}
    </span>
  );
}

export function PresetStep({
  draft,
  presets,
  failed,
  onPick,
}: {
  draft: KioskDraft;
  presets: readonly KioskPreset[] | undefined;
  failed: unknown;
  onPick: (choice: PresetChoice) => void;
}) {
  if (failed) return <QueryFailed error={failed} subject="presets" />;
  return (
    <div role="radiogroup" aria-label="Preset" className="grid gap-3 @[28rem]:grid-cols-2">
      {(presets ?? []).map((p) => (
        <OptionTile
          key={p.id}
          name="kiosk-preset"
          value={p.id}
          label={p.label}
          description={<Ways labels={flows(p.settings.entries)} />}
          icon={PRESET_ICON[p.id]}
          className={draft.preset === p.id ? 'bg-accent-subtle' : undefined}
          checked={draft.preset === p.id}
          onSelect={() => onPick(p.id)}
        />
      ))}
      {presets ? (
        <OptionTile
          name="kiosk-preset"
          value="custom"
          label="Custom"
          description={<Ways labels={['Pass']} />}
          icon={SlidersHorizontal}
          className={draft.preset === 'custom' ? 'bg-accent-subtle' : undefined}
          checked={draft.preset === 'custom'}
          onSelect={() => onPick('custom')}
        />
      ) : null}
    </div>
  );
}

export function DoorStep({
  draft,
  set,
  errors,
  timeZone,
  hoursLabel,
}: {
  draft: KioskDraft;
  set: Set;
  errors: Errors;
  timeZone: string;
  hoursLabel: string[];
}) {
  const problem = draft.ownHours ? hoursProblem(true, draft.hours) : null;
  return (
    <div className="grid gap-6">
      <FormField label="Name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            value={draft.name}
            maxLength={KIOSK_NAME_MAX}
            autoComplete="off"
            placeholder="Front door kiosk"
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </FormField>
      <Titled title="Direction">
        <SegmentedControl
          label="Direction"
          value={draft.direction}
          onValueChange={(direction) => set({ direction })}
          options={(['in', 'both', 'out'] as const).map((value) => ({
            value,
            label: DIRECTION_LABEL[value],
          }))}
        />
      </Titled>
      <div className="grid gap-3">
        <Titled title="Hours">
          <SegmentedControl
            label="Hours"
            value={draft.ownHours ? 'own' : 'session'}
            onValueChange={(v) =>
              set({ ownHours: v === 'own', hours: withOwnHours(v === 'own', draft.hours) })
            }
            options={[
              { value: 'session', label: 'Session hours' },
              { value: 'own', label: 'Own hours' },
            ]}
          />
        </Titled>
        {draft.ownHours ? (
          <>
            <p className="text-xs text-fg-muted">Times are in {zoneLabel(timeZone)}.</p>
            <WeekGrid
              label="Kiosk"
              hours={draft.hours}
              mergeKey="kiosk-hours"
              onChange={(hours) => set({ hours })}
            />
            {problem ? <Callout tone="warning">{problem}</Callout> : null}
          </>
        ) : (
          <ul className="m-0 grid list-none gap-1 p-0 text-sm text-fg-muted">
            {(hoursLabel.length ? hoursLabel : ['Always open']).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function CheckinStep({
  draft,
  set,
  errors,
}: {
  draft: KioskDraft;
  set: Set;
  errors: Errors;
}) {
  const flip = (key: keyof KioskDraft['entries'], on: boolean) =>
    set({
      entries: { ...draft.entries, [key]: on },
      ...(key === 'findMe' && on && draft.findMeKinds.length === 0
        ? { findMeKinds: ['name_phone' as const] }
        : {}),
    });
  return (
    <div className="grid gap-4">
      {(Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[]).map((key) => (
        <SwitchRow
          key={key}
          label={ENTRY_LABEL[key]}
          checked={draft.entries[key]}
          onCheckedChange={(on) => flip(key, on)}
        />
      ))}
      {errors.entries ? <Callout tone="warning">{errors.entries}</Callout> : null}
      {draft.entries.findMe ? (
        <FormField label="Find me asks for" error={errors.findMeKinds}>
          {(p) => (
            <Select
              {...p}
              value={draft.findMeKinds[0] ?? 'name_phone'}
              onValueChange={(v) => set({ findMeKinds: [v as FindMeKind] })}
              options={(Object.keys(KIND_LABEL) as FindMeKind[]).map((value) => ({
                value,
                label: KIND_LABEL[value],
              }))}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
}
