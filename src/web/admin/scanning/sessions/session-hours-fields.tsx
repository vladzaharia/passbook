import { zoneLabel } from '@/web/lib/timezones.ts';
import { Callout, DependentSettings, SwitchRow, WeekGrid } from '@/web/ui/index.ts';
import type { SessionDraft } from './draft.ts';
import { ClosedDates } from './session-closed-dates.tsx';
import { DEFAULT_HOURS, hoursProblem, runsPastMidnight } from './session-hours.ts';

/** "Open at set hours": the week the session scans, by its own clock; outside it, doors read Closed. */
export function SessionHoursFields({
  draft,
  set,
}: {
  draft: SessionDraft;
  set: (patch: Partial<SessionDraft>) => void;
}) {
  const problem = hoursProblem(draft.hoursOn, draft.hours);
  return (
    <section className="grid gap-3" aria-label="Hours">
      <SwitchRow
        label="Open at set hours"
        checked={draft.hoursOn}
        onCheckedChange={(hoursOn) =>
          set({ hoursOn, hours: hoursOn ? (draft.hours ?? DEFAULT_HOURS) : draft.hours })
        }
      />
      <DependentSettings open={draft.hoursOn} className="gap-3">
        <p className="flex items-center gap-2 text-xs font-medium text-fg-muted">
          {zoneLabel(draft.timeZone)}
          {runsPastMidnight(draft.hours) ? (
            <span className="rounded-full border border-border px-2 py-0.5 text-fg-muted">
              Ends next day
            </span>
          ) : null}
        </p>
        <WeekGrid
          label="Session"
          hours={draft.hours}
          mergeKey="session-hours"
          onChange={(hours) => set({ hours })}
        />
        <ClosedDates
          dates={draft.dates}
          timeZone={draft.timeZone}
          onChange={(dates) => set({ dates })}
        />
        {problem ? <Callout tone="warning">{problem}</Callout> : null}
      </DependentSettings>
    </section>
  );
}
