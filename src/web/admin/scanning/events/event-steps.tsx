import { Ban, DoorClosed, DoorOpen, TriangleAlert, Users } from 'lucide-react';
import { useState } from 'react';
import { zoneLabel } from '@/web/lib/timezones.ts';
import type { DateTimeValue } from '@/web/ui/date-time-field.tsx';
import { DateTimeField } from '@/web/ui/date-time-field.tsx';
import { ChoiceGroup, FormField, Input, SectionHead } from '@/web/ui/index.ts';
import { EligibleTemplatePicker } from '../eligible-template-picker.tsx';
import type { EventDraft } from './event-draft.ts';

type Errors = Record<string, string | undefined>;

interface StepProps {
  draft: EventDraft;
  set: (patch: Partial<EventDraft>) => void;
  errors: Errors;
  clear: (field?: string) => void;
}

export function StepEvent({ draft, set, errors }: StepProps) {
  return (
    <>
      <FormField label="Name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            required
            maxLength={80}
          />
        )}
      </FormField>
      <FormField label="Note for staff" error={errors.note}>
        {(p) => (
          <Input
            {...p}
            maxLength={140}
            value={draft.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        )}
      </FormField>
      <p className="-mt-3 text-right text-xs text-fg-muted">{draft.note.length}/140</p>
    </>
  );
}

export function StepPasses({ orgId, draft, set, errors, clear }: StepProps & { orgId: string }) {
  return (
    <>
      <EligibleTemplatePicker
        orgId={orgId}
        selected={draft.templateIds}
        onChange={(templateIds) => {
          clear('templateIds');
          set({ templateIds });
        }}
        requireCheckIn
        error={errors.templateIds}
        errorId="event-templates-error"
      />
      <div className="grid gap-3 @md:grid-cols-2">
        <FormField label="Only passes where" error={errors.match}>
          {(p) => (
            <Input
              {...p}
              value={draft.matchInput}
              onChange={(e) => set({ matchInput: e.target.value })}
              maxLength={64}
            />
          )}
        </FormField>
        <FormField label="Equals" error={errors.matchValues}>
          {(p) => (
            <Input
              {...p}
              placeholder="VIP, Gold"
              value={draft.matchValues}
              onChange={(e) => set({ matchValues: e.target.value })}
            />
          )}
        </FormField>
      </div>
    </>
  );
}

export function StepSchedule({ zone, draft, set, errors, clear }: StepProps & { zone: string }) {
  const change = (key: 'opens' | 'closes', field: string) => (value: DateTimeValue | null) => {
    clear(field);
    if (key === 'opens' && value && draft.closes) {
      set({ opens: value, closes: { ...draft.closes, zone: value.zone } });
    } else set({ [key]: value });
  };
  return (
    <>
      <FormField
        label={`Scanning opens · ${zoneLabel(draft.opens?.zone ?? zone)}`}
        required
        error={errors.opensAt}
      >
        {(p) => (
          <DateTimeField
            {...p}
            value={draft.opens}
            onChange={change('opens', 'opensAt')}
            defaultZone={zone}
          />
        )}
      </FormField>
      <FormField label="Scanning closes" required error={errors.closesAt}>
        {(p) => (
          <DateTimeField
            {...p}
            value={draft.closes}
            onChange={change('closes', 'closesAt')}
            defaultZone={zone}
          />
        )}
      </FormField>
    </>
  );
}

const FULL = [
  {
    options: [
      {
        value: 'warn',
        label: 'Warn',
        line: 'Staff can still let someone in.',
        icon: TriangleAlert,
      },
      { value: 'refuse', label: 'Refuse', line: 'No one gets in, whatever their role.', icon: Ban },
    ],
  },
] as const;
const REENTRY = [
  {
    options: [
      { value: 'yes', label: 'Allowed', line: 'A holder can scan in again.', icon: DoorOpen },
      { value: 'no', label: 'Not allowed', line: 'One entry per pass.', icon: DoorClosed },
    ],
  },
] as const;

export function StepLimits({
  draft,
  set,
  errors,
  clear,
  allowGuests,
}: StepProps & { allowGuests?: boolean }) {
  const [capped, setCapped] = useState(() => Boolean(draft.capacity));
  return (
    <>
      {allowGuests ? (
        <SectionHead
          icon={Users}
          title="Member and guests"
          id="event-arrivals"
          toggle={{
            checked: draft.arrivals !== null,
            label: 'Count each person',
            onChange: (on) => {
              clear('arrivals');
              clear('capacity');
              set({ arrivals: on ? draft.capacity : null });
              if (!on) setCapped(Boolean(draft.capacity));
            },
          }}
        >
          <FormField label="Maximum inside" error={errors.capacity}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                value={draft.capacity}
                onChange={(e) => set({ capacity: e.target.value })}
              />
            )}
          </FormField>
          <FormField label="First admissions" error={errors.arrivals}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                max={1_000_000}
                value={draft.arrivals ?? ''}
                onChange={(e) => set({ arrivals: e.target.value })}
              />
            )}
          </FormField>
        </SectionHead>
      ) : null}
      {draft.arrivals === null ? (
        <>
          <SectionHead
            icon={Users}
            title="Capacity"
            id="event-capacity"
            toggle={{
              checked: capped,
              label: 'Limit capacity',
              onChange: (on) => {
                clear('hardLimit');
                setCapped(on);
                if (!on) set({ capacity: '', hardLimit: false });
              },
            }}
          >
            <FormField label="Capacity" error={errors.capacity}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={1}
                  value={draft.capacity}
                  onChange={(e) => set({ capacity: e.target.value })}
                />
              )}
            </FormField>
            <ChoiceGroup
              label="When full"
              idPrefix="event-full"
              sections={FULL}
              value={draft.hardLimit ? 'refuse' : 'warn'}
              onChange={(v) => {
                clear('hardLimit');
                set({ hardLimit: v === 'refuse' });
              }}
            />
          </SectionHead>
          <ChoiceGroup
            label="Re-entry"
            idPrefix="event-reentry"
            sections={REENTRY}
            value={draft.reentry ? 'yes' : 'no'}
            onChange={(v) => set({ reentry: v === 'yes' })}
          />
        </>
      ) : null}
    </>
  );
}
