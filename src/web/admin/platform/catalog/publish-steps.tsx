import { CalendarClock, Globe, Lock, TrendingDown } from 'lucide-react';
import type { PublishCatalog } from '@/shared/contracts/catalog-publish.ts';
import {
  ChoiceGroup,
  FormField,
  NumberField,
  type ReviewConsequence,
  Skeleton,
  type WizardReviewSection,
} from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import type { MatrixPlan } from './matrix-model.ts';
import { groupChanges, lowersLimit, PublishChanges } from './publish-changes.tsx';
import type { CatalogDiff } from './publish-queries.ts';

export type PublishStepId = 'changes' | 'prices' | 'review';

export const PUBLISH_STEPS = [
  { id: 'changes', title: 'Changes', heading: 'What changed' },
  { id: 'prices', title: 'Prices', heading: 'Set prices' },
  { id: 'review', title: 'Review', heading: 'Check and publish' },
] as const;

export const PUBLISH_HINTS: Partial<Record<PublishStepId, string>> = {
  changes: 'Fix the errors.',
  prices: 'Enter 0 to 365 days.',
  review: 'Reload the draft.',
};

export interface PublishOptions {
  movePrices: PublishCatalog['movePrices'];
  noticeDays: number | null;
}

const MOVE = [
  { value: 'none', label: 'Keep current prices', icon: Lock },
  { value: 'next_period', label: 'Move at next period', icon: CalendarClock },
] as const;

export const MOVE_LABEL: Record<PublishCatalog['movePrices'], string> = {
  none: 'Keep current prices',
  next_period: 'Move at next period',
};

export const word = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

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

export function StepPrices({
  options,
  onChange,
  noticeError,
}: {
  options: PublishOptions;
  onChange: (next: PublishOptions) => void;
  noticeError: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ChoiceGroup
        label="Prices"
        idPrefix="publish-move"
        sections={[{ options: MOVE }]}
        value={options.movePrices}
        onChange={(v) => onChange({ ...options, movePrices: v })}
      />
      <FormField label="Notice" error={noticeError}>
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

/** Review: the counts per plan, the price choice, then what it does to organizations. */
export function reviewSections(
  changes: readonly CatalogDiff['changes'][number][],
  plans: readonly MatrixPlan[],
  options: PublishOptions,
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
  ];
}

/** Follows the choice, and the limits this version lowers. */
export function reviewConsequences(
  changes: readonly CatalogDiff['changes'][number][],
  options: PublishOptions,
): ReviewConsequence[] {
  return [
    options.movePrices === 'none'
      ? { icon: Lock, text: 'Current subscriptions keep their prices.' }
      : { icon: CalendarClock, text: "Prices move at each organization's next period." },
    ...(lowersLimit(changes)
      ? [{ icon: TrendingDown, text: "Lower limits apply at each organization's next period." }]
      : []),
  ];
}
