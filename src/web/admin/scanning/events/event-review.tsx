import { CalendarClock, DoorOpen, Layers, StickyNote, Ticket, Users } from 'lucide-react';
import { formatWallTime } from '@/web/lib/format.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import type { DateTimeValue } from '@/web/ui/date-time-field.tsx';
import { WizardReview } from '@/web/ui/index.ts';
import type { EventDraft, EventStepId } from './event-draft.ts';

const when = (v: DateTimeValue | null) => (v?.local ? formatWallTime(v.local) : 'Not set');

const CONSEQUENCES = [{ icon: Ticket, text: 'Holders’ passes show this event.' }];

/** What the event will be, by step. */
export function EventReview({
  draft,
  onEdit,
}: {
  draft: EventDraft;
  onEdit: (id: EventStepId) => void;
}) {
  const n = draft.templateIds.length;
  const match = draft.matchInput.trim();
  return (
    <WizardReview<EventStepId>
      onEdit={onEdit}
      consequences={CONSEQUENCES}
      sections={[
        {
          id: 'event',
          title: 'Event',
          rows: [
            { icon: CalendarClock, title: draft.name.trim() },
            ...(draft.note.trim()
              ? [{ icon: StickyNote, title: draft.note.trim(), line: 'Note for staff' }]
              : []),
          ],
        },
        {
          id: 'passes',
          title: 'Passes',
          rows: [
            { icon: Layers, title: `${n} ${n === 1 ? 'template' : 'templates'}` },
            ...(match
              ? [
                  {
                    icon: Ticket,
                    title: `${match} = ${draft.matchValues.trim()}`,
                    line: 'Only passes where',
                  },
                ]
              : []),
          ],
        },
        {
          id: 'schedule',
          title: 'Schedule',
          rows: [
            {
              icon: CalendarClock,
              title: when(draft.opens),
              line: 'Opens',
              ...(draft.opens ? { meta: zoneLabel(draft.opens.zone) } : {}),
            },
            { icon: CalendarClock, title: when(draft.closes), line: 'Closes' },
          ],
        },
        {
          id: 'limits',
          title: 'Limits',
          rows: [
            {
              icon: Users,
              title: draft.capacity ? `Cap ${draft.capacity}` : 'No cap',
              line: draft.capacity
                ? draft.arrivals !== null || draft.hardLimit
                  ? 'Full refuses'
                  : 'Full warns'
                : undefined,
            },
            ...(draft.arrivals !== null
              ? [
                  {
                    icon: Users,
                    title: `${draft.arrivals} first admissions`,
                    line: 'Member and guests',
                  },
                ]
              : []),
            {
              icon: DoorOpen,
              title: draft.arrivals !== null || draft.reentry ? 'Re-entry allowed' : 'No re-entry',
            },
          ],
        },
      ]}
    />
  );
}
