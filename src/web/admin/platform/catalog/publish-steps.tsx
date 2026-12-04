import type { CatalogImpact, PublishCatalog } from '@/shared/contracts/catalog-publish.ts';
import { CATALOG_HOLD_COPY } from '@/shared/copy/catalog-hold.ts';
import {
  FormField,
  NumberField,
  RadioGroup,
  Skeleton,
  type WizardReviewSection,
} from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import type { MatrixPlan } from './matrix-model.ts';
import { groupChanges, PublishChanges } from './publish-changes.tsx';
import { PublishImpact } from './publish-impact.tsx';
import type { CatalogDiff } from './publish-queries.ts';

export type PublishStepId = 'changes' | 'impact' | 'prices' | 'review';

export const PUBLISH_STEPS = [
  { id: 'changes', title: 'Changes', heading: 'Check the changes' },
  { id: 'impact', title: 'Impact', heading: 'Check who is affected' },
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
  { value: 'none', label: 'Keep current prices' },
  { value: 'next_period', label: 'Move at next period' },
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
}: {
  options: PublishOptions;
  onChange: (next: PublishOptions) => void;
  noticeError: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-4">
      <RadioGroup
        legend="Prices"
        options={MOVE}
        value={options.movePrices}
        onValueChange={(v) =>
          onChange({ ...options, movePrices: v as PublishCatalog['movePrices'] })
        }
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

/** One section per step: the count per plan, then the price choice and notice. */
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
      items: groupChanges(changes, plans).map((g) => ({
        label: g.name,
        value: (
          <span className="inline-flex items-center gap-2">
            {g.icon ? <PlanIcon id={g.icon} className="size-5" /> : null}
            {word(g.items.length, 'change')}
          </span>
        ),
      })),
    },
    {
      id: 'prices',
      title: 'Prices',
      items: [
        { label: 'Existing prices', value: MOVE_LABEL[options.movePrices] },
        { label: 'Notice', value: word(options.noticeDays ?? 0, 'day') },
        ...(impact && impact.raises > 0
          ? [{ label: 'Applies', value: CATALOG_HOLD_COPY.review }]
          : []),
      ],
    },
  ];
}
