import { Ban, TriangleAlert, Users } from 'lucide-react';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { ChoiceGroup, FormField, Input, NumberField, SectionHead } from '@/web/ui/index.ts';
import { InfoSwitchRow } from '../info-tip.tsx';
import { SESSION_CLOCK, withTrack, type ZoneDraft } from './zone-draft.ts';

export interface OccupancyErrors {
  capacity?: string;
  maxStay?: string;
  clearAt?: string;
}

const WHEN_FULL = [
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

/** The zone wizard's Occupancy step: the count switch, tap out, capacity and what happens when full. */
export function OccupancyFields({
  draft,
  set,
  errors,
  inNow,
}: {
  draft: ZoneDraft;
  set: (next: ZoneDraft) => void;
  errors: OccupancyErrors;
  inNow: number | null;
}) {
  const clock = draft.timeZone === SESSION_CLOCK ? 'session’s clock' : zoneLabel(draft.timeZone);
  return (
    <div className="@container flex flex-col gap-4">
      <div className="relative">
        {inNow !== null ? (
          <p
            role="status"
            className="absolute top-0 right-14 flex h-9 items-center text-xs text-fg-muted"
          >
            {inNow} inside now
          </p>
        ) : null}
        <SectionHead
          icon={Users}
          title="Count who is inside"
          id="zone-count"
          toggle={{
            checked: draft.track,
            onChange: (track) => set(withTrack(draft, track)),
            label: 'Count who is inside',
          }}
        >
          <InfoSwitchRow
            label="Require tap out"
            info="A second entry waits for a tap-out. Put an Out or Both scanner at the exit."
            checked={draft.enforce}
            onCheckedChange={(enforce) => set({ ...draft, enforce })}
          />
          <div className="grid gap-4 @[30rem]:grid-cols-3">
            <FormField label="Capacity" error={errors.capacity}>
              {(p) => (
                <NumberField
                  {...p}
                  unit="people"
                  className="w-full"
                  min={1}
                  max={100000}
                  value={draft.capacity}
                  onValueChange={(capacity) =>
                    set({
                      ...draft,
                      capacity,
                      hardLimit: capacity === null ? false : draft.hardLimit,
                    })
                  }
                />
              )}
            </FormField>
            <FormField label="Max stay" error={errors.maxStay}>
              {(p) => (
                <NumberField
                  {...p}
                  unit="min"
                  className="w-full"
                  min={15}
                  max={2880}
                  value={draft.maxStayMinutes}
                  onValueChange={(maxStayMinutes) => set({ ...draft, maxStayMinutes })}
                />
              )}
            </FormField>
            <FormField label={`Clear at · ${clock}`} error={errors.clearAt}>
              {(p) => (
                <Input
                  {...p}
                  type="time"
                  value={draft.clearAt}
                  onChange={(e) => set({ ...draft, clearAt: e.target.value })}
                />
              )}
            </FormField>
          </div>
          {draft.capacity !== null ? (
            <ChoiceGroup
              label="When full"
              idPrefix="zone-full"
              sections={WHEN_FULL}
              value={draft.hardLimit ? 'refuse' : 'warn'}
              onChange={(v) => set({ ...draft, hardLimit: v === 'refuse' })}
            />
          ) : null}
        </SectionHead>
      </div>
    </div>
  );
}
