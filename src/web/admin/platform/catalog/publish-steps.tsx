import { CalendarClock, Gauge, Globe, Lock, ToggleLeft, TrendingDown, Users } from 'lucide-react';
import type { CatalogImpact, PublishCatalog } from '@/shared/contracts/catalog-publish.ts';
import { CATALOG_HOLD_COPY } from '@/shared/copy/catalog-hold.ts';
import { featureLabel } from '@/shared/entitlement-options.ts';
import { pluralize } from '@/web/lib/format.ts';
import {
  ChoiceGroup,
  FormField,
  NumberField,
  type ReviewConsequence,
  Skeleton,
  type WizardReviewSection,
} from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { InfoTip } from './info-tip.tsx';
import type { MatrixPlan } from './matrix-model.ts';
import { cutsOf, groupChanges, PublishChanges } from './publish-changes.tsx';
import { PublishImpact } from './publish-impact.tsx';
import type { CatalogDiff } from './publish-queries.ts';

export type PublishStepId = 'changes' | 'impact' | 'prices' | 'review';

export const PUBLISH_STEPS = [
  { id: 'changes', title: 'Changes', heading: 'What changed' },
  { id: 'impact', title: 'Impact', heading: 'Who is affected' },
  { id: 'prices', title: 'Prices', heading: 'Set prices' },
  { id: 'review', title: 'Review', heading: 'Check and publish' },
] as const;

export const PUBLISH_HINTS: Partial<Record<PublishStepId, string>> = {
  changes: 'Fix the errors.',
  impact: 'Reload the impact.',
  prices: 'Enter 0 to 365 days.',
  review: 'Reload the draft.',
};

export interface PublishOptions {
  movePrices: PublishCatalog['movePrices'];
  noticeDays: number | null;
}

const MOVE = [
  {
    value: 'none',
    label: 'Keep current prices',
    line: 'Subscriptions stay on the version they were sold on.',
    icon: Lock,
  },
  {
    value: 'next_period',
    label: 'Move at next period',
    line: 'Saved with the version. Subscriptions are not moved yet.',
    icon: CalendarClock,
  },
] as const;

export const MOVE_LABEL: Record<PublishCatalog['movePrices'], string> = {
  none: 'Keep current prices',
  next_period: 'Move at next period',
};

export const word = pluralize;

export function StepChanges({
  diff,
  loading,
  failed,
  errors,
  plans,
}: {
  diff: CatalogDiff | undefined;
  loading: boolean;
  failed: boolean;
  errors: readonly { rule: string; message: string }[];
  plans: readonly MatrixPlan[];
}) {
  const changes = diff?.changes ?? [];
  return (
    <div className="flex flex-col gap-4">
      {errors.length > 0 ? (
        <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
          {errors.map((v) => (
            <li key={`${v.rule}:${v.message}`}>{v.message}</li>
          ))}
        </ul>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-danger">
          Could not load the changes.
        </p>
      ) : diff ? (
        <>
          <p className="text-sm text-fg-strong">{word(changes.length, 'change')}</p>
          <PublishChanges changes={changes} plans={plans} />
        </>
      ) : loading ? (
        <Skeleton className="h-24" />
      ) : null}
    </div>
  );
}

export function StepImpact({
  impact,
  loading,
  failed,
  plans,
}: {
  impact: CatalogImpact | undefined;
  loading: boolean;
  failed: boolean;
  plans: readonly MatrixPlan[];
}) {
  if (failed)
    return (
      <p role="alert" className="text-sm text-danger">
        Could not load the impact.
      </p>
    );
  if (impact) return <PublishImpact impact={impact} plans={plans} />;
  return loading ? <Skeleton className="h-24" /> : null;
}

export function StepPrices({
  options,
  onChange,
  noticeError,
  onCommit,
}: {
  options: PublishOptions;
  onChange: (next: PublishOptions) => void;
  noticeError: string | undefined;
  onCommit?: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ChoiceGroup
        label="Prices"
        idPrefix="publish-move"
        sections={[{ options: MOVE }]}
        value={options.movePrices}
        onChange={(v) => onChange({ ...options, movePrices: v })}
        onCommit={onCommit}
      />
      <FormField
        label={
          <>
            Notice
            <InfoTip text="Whole days before a lower limit or a removed feature reaches an organization already on the plan." />
          </>
        }
        error={noticeError}
      >
        {(c) => (
          <NumberField
            {...c}
            value={options.noticeDays}
            unit="days"
            min={0}
            max={365}
            onValueChange={(n) => onChange({ ...options, noticeDays: n })}
          />
        )}
      </FormField>
    </div>
  );
}

/** The rail value of the Impact step. */
export const impactSummary = (impact: CatalogImpact): string =>
  impact.raises > 0
    ? `Held ${impact.holdHours} h`
    : impact.changes.length === 0
      ? 'No gate changes'
      : pluralize(impact.changes.length, 'gate change');

/** The Review band: how many gates move, for how many organizations, and when it applies. */
function impactSection(impact: CatalogImpact): WizardReviewSection<PublishStepId> {
  const orgs = [...new Map(impact.changes.map((c) => [c.preset, c.orgs]))].reduce(
    (n, [, o]) => n + o,
    0,
  );
  return {
    id: 'impact',
    title: 'Impact',
    items: [
      { label: 'Gates', value: pluralize(impact.changes.length, 'change') },
      { label: 'Organizations', value: String(orgs) },
      ...(impact.raises > 0 ? [{ label: 'Applies', value: CATALOG_HOLD_COPY.review }] : []),
    ],
  };
}

/** Review: the counts per plan, the price choice, then what it does to organizations. */
export function reviewSections(
  changes: readonly CatalogDiff['changes'][number][],
  plans: readonly MatrixPlan[],
  options: PublishOptions,
  impact?: CatalogImpact,
): WizardReviewSection<PublishStepId>[] {
  return [
    {
      id: 'changes',
      title: 'Changes',
      rows: groupChanges(changes, plans).map((g) => ({
        icon: g.icon ? undefined : Globe,
        avatar: g.icon ? <PlanIcon id={g.icon} className="size-6" /> : undefined,
        title: g.name,
        meta: word(g.items.length, 'change'),
      })),
    },
    {
      id: 'prices',
      title: 'Prices',
      items: [
        { label: 'Existing prices', value: MOVE_LABEL[options.movePrices] },
        { label: 'Notice', value: word(options.noticeDays ?? 0, 'day') },
      ],
    },
    ...(impact ? [impactSection(impact)] : []),
  ];
}

/** What the publish does, as the server does it: nothing here is a promise the job does not keep. */
export function reviewConsequences(
  changes: readonly CatalogDiff['changes'][number][],
  options: PublishOptions,
  impact?: CatalogImpact,
): ReviewConsequence[] {
  const cuts = cutsOf(changes);
  const days = options.noticeDays ?? 0;
  // A publish that raises a gate waits out the hold first; everything below starts when it runs.
  const held = (impact?.raises ?? 0) > 0;
  const now = held ? 'when the publish runs' : 'now';
  const when =
    days === 0
      ? `apply ${now}.`
      : `wait ${pluralize(days, 'day')}, then start at each organization's next billing date (term end for annual).`;
  return [
    held
      ? {
          icon: Users,
          text: `The whole publish waits ${impact?.holdHours} h. An admin can cancel it.`,
        }
      : { icon: Users, text: 'Organizations on these plans get the new limits now.' },
    { icon: Globe, text: 'New sign-ups and quotes use this version.' },
    options.movePrices === 'none'
      ? { icon: Lock, text: 'Current subscriptions keep their prices.' }
      : {
          icon: CalendarClock,
          text: 'Current subscriptions keep their prices until they change plan.',
        },
    ...(cuts.limits ? [{ icon: TrendingDown, text: `Lower limits ${when}` }] : []),
    ...(cuts.features
      ? [{ icon: ToggleLeft, text: `Removed features and lower levels ${when}` }]
      : []),
    ...cuts.caps.map((key) => ({
      icon: Gauge,
      text: `${featureLabel(key)}: a new cap applies ${now}.`,
    })),
  ];
}
