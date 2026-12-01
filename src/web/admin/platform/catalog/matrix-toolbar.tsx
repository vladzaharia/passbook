import { ChevronsDownUp, ChevronsUpDown, Search } from 'lucide-react';
import { Button, Input, SegmentedControl, Select } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import type { MatrixFilter, MatrixPlan } from './matrix-model.ts';

export interface MatrixToolbarProps {
  query: string;
  onQuery: (q: string) => void;
  filter: MatrixFilter;
  onFilter: (f: MatrixFilter) => void;
  edited: number;
  allOpen: boolean;
  onToggleAll: () => void;
  /** Phone layout: one plan at a time. */
  narrow: boolean;
  plans: readonly MatrixPlan[];
  plan: string;
  onPlan: (id: string) => void;
}

/** Search, the All / Differ / Edited segments, Expand all, and on a phone the plan switcher. */
export function MatrixToolbar(p: MatrixToolbarProps) {
  return (
    <search className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-1 basis-56 sm:max-w-64">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <Input
          type="search"
          aria-label="Search features"
          placeholder="Search features"
          value={p.query}
          onChange={(e) => p.onQuery(e.target.value)}
          className="pl-9"
        />
      </div>
      <SegmentedControl<MatrixFilter>
        label="Show"
        value={p.filter}
        onValueChange={p.onFilter}
        options={[
          { value: 'all', label: 'All' },
          { value: 'differ', label: 'Differ by plan' },
          { value: 'edited', label: p.edited ? `Edited ${p.edited}` : 'Edited' },
        ]}
      />
      {p.narrow ? (
        <Select
          label="Plan"
          value={p.plan}
          onValueChange={p.onPlan}
          className="min-w-0 flex-1 basis-40"
          options={p.plans.map((pl) => ({
            value: pl.id,
            label: pl.name,
            icon: <PlanIcon id={pl.iconId} className="size-5" />,
          }))}
        />
      ) : null}
      <Button
        variant="ghost"
        className="sm:ml-auto"
        iconStart={p.allOpen ? <ChevronsDownUp aria-hidden /> : <ChevronsUpDown aria-hidden />}
        onClick={p.onToggleAll}
      >
        {p.allOpen ? 'Collapse all' : 'Expand all'}
      </Button>
    </search>
  );
}
