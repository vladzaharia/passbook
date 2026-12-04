import {
  Bell,
  CalendarClock,
  Clock,
  Filter,
  Globe,
  Layers,
  MessageSquare,
  Tag,
  Timer,
  Users,
} from 'lucide-react';
import { useState } from 'react';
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

type Due = Parameters<typeof RulePreview>[0];
type ReviewId = RuleStepId | 'due';

/** "It checks daily at 10:00 London (GMT)." */
export function checkLine(state: RuleState): string {
  if (state.unit === 'hour') return 'It checks every hour.';
  return `It checks daily at ${state.sendAt} ${zoneLabel(state.timeZone || DEFAULT_TIME_ZONE)}.`;
}

/** What sending does, once the rule is on. */
export function consequencesOf(state: RuleState, due: Due): ReviewConsequence[] {
  const now = due.data?.days[0]?.count;
  return [
    {
      icon: Bell,
      text:
        now === undefined
          ? 'Holders get it as they become due.'
          : `${plural(now, 'holder')} ${now === 1 ? 'gets' : 'get'} it now; the rest as they become due.`,
    },
    { icon: Clock, text: checkLine(state) },
  ];
}

/** "{n} passes are due", with a Show link to the days. */
function dueRow(due: Due, shown: boolean, toggle: () => void): ReviewRow {
  const total = due.data?.total;
  return {
    icon: Users,
    title: due.blocked
      ? 'Finish the rule to see who is due.'
      : total === undefined
        ? 'Counting who is due'
        : `${plural(total, 'pass', 'passes')} ${total === 1 ? 'is' : 'are'} due`,
    line: shown ? <RulePreview {...due} /> : undefined,
    meta:
      total === undefined ? undefined : (
        <Button size="sm" variant="ghost" aria-expanded={shown} onClick={toggle}>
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
  onEdit,
}: {
  state: RuleState;
  fields: readonly FieldDef[];
  /** Names of the chosen templates. */
  names: readonly string[];
  preview: Due;
  org: { id: string; name: string; accent: string | null } | undefined;
  onEdit: (step: RuleStepId) => void;
}) {
  const [shown, setShown] = useState(false);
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
        { icon: Timer, title: clear, meta: 'Clear after' },
      ],
    },
    {
      id: 'due',
      title: 'Due now',
      edit: false,
      rows: [dueRow(preview, shown, () => setShown(!shown))],
    },
  ];
  return (
    <WizardReview
      sections={sections}
      onEdit={(id) => id !== 'due' && onEdit(id)}
      consequences={consequencesOf(state, preview)}
    />
  );
}
