import {
  Bell,
  CalendarClock,
  Clock,
  Filter,
  Gauge,
  Globe,
  Layers,
  MessageSquare,
  Tag,
  Timer,
  Users,
} from 'lucide-react';
import { useId, useState } from 'react';
import { plural } from '@/shared/plural.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { zoneLabel } from '../../lib/timezones.ts';
import {
  Button,
  type ReviewConsequence,
  type ReviewRow,
  WizardReview,
  type WizardReviewSection,
} from '../../ui/index.ts';
import type { FieldDef } from '../passes/schema-form/index.ts';
import { CLEAR_CHOICES } from './labels.ts';
import { LockScreenNotice } from './lock-screen.tsx';
import { RulePreview } from './rule-preview.tsx';
import type { RuleState } from './rule-state.ts';
import { type RuleStepId, whenSummary } from './rule-steps.tsx';

type Due = Parameters<typeof RulePreview>[0] & {
  /** The preview request failed. */
  error?: unknown;
  retry?: () => void;
};
type ReviewId = RuleStepId | 'due';

/** "It checks daily at 10:00 London (GMT)." */
export function checkLine(state: RuleState): string {
  if (state.unit === 'hour') return 'It checks every hour.';
  return `It checks daily at ${state.sendAt} ${zoneLabel(state.timeZone || DEFAULT_TIME_ZONE)}.`;
}

/** The calendar date ("2026-12-03") in the zone. */
export const todayIn = (zone: string, now: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** What the rule does once it is on. An edit says nothing about who gets it today. */
export function consequencesOf(
  state: RuleState,
  due: Due,
  editing: boolean,
  now: Date = new Date(),
): ReviewConsequence[] {
  const date = todayIn(state.timeZone || DEFAULT_TIME_ZONE, now);
  // No entry for today means nobody is due today.
  const today = due.data ? (due.data.days.find((d) => d.date === date)?.count ?? 0) : undefined;
  const when = state.unit === 'hour' ? 'today' : `today at ${state.sendAt}`;
  const lines: ReviewConsequence[] = [];
  if (!editing)
    lines.push({
      icon: Bell,
      text:
        today === undefined
          ? 'Holders get it as they become due.'
          : `${plural(today, 'holder')} ${today === 1 ? 'gets' : 'get'} it ${when}; the rest as they become due.`,
    });
  const held = due.data?.atLimit ?? 0;
  if (!editing && held > 0)
    lines.push({
      icon: Gauge,
      text: `${plural(held, 'holder')} may wait: today's limit is reached.`,
    });
  lines.push({ icon: Clock, text: checkLine(state) });
  return lines;
}

/** "{n} passes due in 14 days", with a Show link to the days. */
function dueRow(due: Due, shown: boolean, toggle: () => void, panel: string): ReviewRow {
  const total = due.data?.total;
  const { error, retry, ...preview } = due;
  const failed = error !== undefined && error !== null && total === undefined;
  return {
    icon: Users,
    title: due.blocked
      ? 'Finish the rule to see who is due.'
      : failed
        ? 'Could not count who is due'
        : total === undefined
          ? 'Counting who is due'
          : `${plural(total, 'pass', 'passes')} due in 14 days`,
    line: failed ? undefined : (
      <div id={panel} hidden={!shown}>
        {shown ? <RulePreview {...preview} /> : null}
      </div>
    ),
    meta: failed ? (
      <Button size="sm" variant="outline" onClick={retry}>
        Try again
      </Button>
    ) : total === undefined ? undefined : (
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={shown}
        aria-controls={panel}
        onClick={toggle}
      >
        {shown ? 'Hide' : 'Show'}
      </Button>
    ),
  };
}

/** What the rule will do, by step, then who is due now and what happens. */
export function RuleReview({
  state,
  fields,
  names,
  preview,
  org,
  editing,
  onEdit,
}: {
  state: RuleState;
  fields: readonly FieldDef[];
  /** Names of the chosen templates. */
  names: readonly string[];
  preview: Due;
  org: { id: string; name: string; accent: string | null } | undefined;
  /** Saving a rule that exists. */
  editing: boolean;
  onEdit: (step: RuleStepId) => void;
}) {
  const [shown, setShown] = useState(false);
  const panel = useId();
  const clear = CLEAR_CHOICES.find((c) => c.value === state.clear)?.label ?? state.clear;
  const text = state.message.trim();
  const sections: WizardReviewSection<ReviewId>[] = [
    {
      id: 'passes',
      title: 'Passes',
      rows: [
        { icon: Tag, title: state.name.trim() },
        { icon: Layers, title: names.join(', ') },
        ...(state.match.length
          ? [{ icon: Filter, title: plural(state.match.length, 'condition') }]
          : []),
      ],
    },
    {
      id: 'when',
      title: 'When',
      rows: [
        { icon: CalendarClock, title: whenSummary(state, fields) ?? '' },
        { icon: Globe, title: zoneLabel(state.timeZone || DEFAULT_TIME_ZONE) },
      ],
    },
    {
      id: 'message',
      title: 'Message',
      rows: [
        {
          icon: MessageSquare,
          title: text,
          line: org && text ? <LockScreenNotice org={org} text={text} /> : undefined,
        },
        { icon: Timer, title: clear, line: 'Clear after' },
      ],
    },
    {
      id: 'due',
      title: 'Due now',
      edit: false,
      rows: [dueRow(preview, shown, () => setShown(!shown), panel)],
    },
  ];
  return (
    <WizardReview
      sections={sections}
      onEdit={(id) => id !== 'due' && onEdit(id)}
      consequences={consequencesOf(state, preview, editing)}
    />
  );
}
