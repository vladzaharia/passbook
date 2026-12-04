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

const EXTRAS = ['code', 'walkIn', 'leaving'] as const;
const FIND_SHORT: Record<FindMeKind, string> = {
  name_phone: 'Name and phone',
  email: 'Email',
  member: 'Member no.',
};

/** The tile's one-line form of the find-me kinds. */
const FIND_TILE: Record<FindMeKind, string> = {
  name_phone: 'Name, phone',
  email: 'Email',
  member: 'Member no.',
};

/** What a preset adds to the base (a pass and Find me), so each tile reads differently. */
export function tileOf(p: KioskPreset): PresetTile {
  const extras = EXTRAS.filter((k) => p.settings.entries[k]).map((k) => ENTRY_LABEL[k]);
  return {
    value: p.id,
    label: p.label,
    icon: PRESET_ICON[p.id],
    line: extras.length ? extras.join(', ') : 'Pass and find me',
    finds: p.settings.findMeKinds.map((k) => FIND_TILE[k]).join(' / '),
  };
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
  return <PresetPicker tiles={(presets ?? []).map(tileOf)} value={draft.preset} onPick={onPick} />;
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
        <Titled title="Find me asks for">
          <SegmentedControl
            label="Find me asks for"
            value={draft.findMeKinds[0] ?? 'name_phone'}
            onValueChange={(v) => set({ findMeKinds: [v] })}
            options={(Object.keys(KIND_LABEL) as FindMeKind[]).map((value) => ({
              value,
              label: FIND_SHORT[value],
            }))}
          />
          {errors.findMeKinds ? <Callout tone="warning">{errors.findMeKinds}</Callout> : null}
        </Titled>
      ) : null}
    </div>
  );
}
