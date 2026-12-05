import {
  Building2,
  Clapperboard,
  Dumbbell,
  GraduationCap,
  KeyRound,
  Landmark,
  Laptop,
  LogOut,
  type LucideIcon,
  Search,
  Star,
  Stethoscope,
  Ticket,
  UserPlus,
} from 'lucide-react';
import type { KioskPreset } from '@/shared/contracts/scan-kiosk-admin.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import {
  Callout,
  ChoiceGroup,
  FormField,
  Input,
  QueryFailed,
  SegmentedControl,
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
import { PresetPicker, type PresetTile } from './kiosk-preset-picker.tsx';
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

const FIND_SHORT: Record<FindMeKind, string> = {
  name_phone: 'Name and phone',
  email: 'Email',
  member: 'Member no.',
};

/** Every tile reads the same way: the ways in beyond the pass, then what Find me asks for. */
export function tileOf(p: KioskPreset): PresetTile {
  const ways: string[] = (Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[])
    .filter((k) => k !== 'pass' && p.settings.entries[k])
    .map((k) => ENTRY_LABEL[k]);
  if (p.settings.direction === 'both') ways.push('In and out');
  return {
    value: p.id,
    label: p.label,
    icon: PRESET_ICON[p.id],
    line: ways.length ? ways.join(' · ') : 'Pass only',
    finds: p.settings.entries.findMe
      ? `Asks for ${p.settings.findMeKinds.map((k) => FIND_SHORT[k].toLowerCase()).join(' or ')}`
      : 'No find me',
  };
}

export function PresetStep({
  draft,
  presets,
  failed,
  onPick,
  onCommit,
}: {
  draft: KioskDraft;
  presets: readonly KioskPreset[] | undefined;
  failed: unknown;
  onPick: (choice: PresetChoice) => void;
  onCommit: (choice: PresetChoice) => void;
}) {
  if (failed) return <QueryFailed error={failed} subject="presets" />;
  return (
    <PresetPicker
      tiles={(presets ?? []).map(tileOf)}
      value={draft.preset}
      onPick={onPick}
      onCommit={onCommit}
    />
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

const ENTRY_ICON: Record<keyof typeof ENTRY_LABEL, LucideIcon> = {
  pass: Ticket,
  findMe: Search,
  code: KeyRound,
  walkIn: UserPlus,
  leaving: LogOut,
};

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
    <div className="grid gap-5">
      <ul className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised p-0">
        {(Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[]).map((key) => {
          const Icon = ENTRY_ICON[key];
          const on = draft.entries[key];
          return (
            <li key={key} className={`px-4 py-3 wl-colors ${on ? 'bg-accent-subtle/40' : ''}`}>
              <SwitchRow
                label={
                  <span className="inline-flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className={`grid size-8 place-items-center rounded-md ${on ? 'bg-accent-subtle text-accent' : 'bg-surface-sunken text-fg-muted'}`}
                    >
                      <Icon className="size-4" />
                    </span>
                    {ENTRY_LABEL[key]}
                  </span>
                }
                checked={on}
                onCheckedChange={(v) => flip(key, v)}
              />
            </li>
          );
        })}
      </ul>
      {errors.entries ? <Callout tone="warning">{errors.entries}</Callout> : null}
      {draft.entries.findMe ? (
        <ChoiceGroup
          multiple
          label="Find me asks for"
          idPrefix="kiosk-findme"
          value={draft.findMeKinds}
          onChange={(next) => {
            if (next.length > 0 && next.length <= 3) set({ findMeKinds: next });
          }}
          error={errors.findMeKinds}
          sections={[
            {
              options: (Object.keys(FIND_SHORT) as FindMeKind[]).map((value) => ({
                value,
                label: FIND_SHORT[value],
              })),
            },
          ]}
        />
      ) : null}
    </div>
  );
}
