import { type CSSProperties, useId } from 'react';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatCount } from '@/web/lib/format.ts';
import { Badge } from '@/web/ui/index.ts';
import { ChoiceMark } from '@/web/ui/tile-face.tsx';
import { type LimitRow, type PlanView, viewOfValues } from '../../plan/limits.ts';
import { FeatureChecklist, FooterRow, LimitList } from '../../plan/plan-parts.tsx';
import { planIcon } from './plan-icons.ts';
import './plans.css';

const BRIEF: readonly (readonly [key: string, one: string, many: string])[] = [
  ['members', 'member', 'members'],
  ['passes.live', 'pass', 'passes'],
  ['scanning.devices', 'scanner', 'scanners'],
];

/** The phone's one line: "3 members · 500 passes · 2 scanners". A zero cap is left out. */
export function planBrief(rows: readonly LimitRow[]): string {
  return BRIEF.flatMap(([key, one, many]) => {
    const limit = rows.find((r) => r.key === key)?.limit;
    if (limit === undefined || limit === 0) return [];
    if (limit === null) return [`Unlimited ${many}`];
    return [`${formatCount(limit)} ${limit === 1 ? one : many}`];
  }).join(' · ');
}

export interface PlanTileProps {
  plan: PresetOptionDto;
  isCurrent: boolean;
  /** The Current badge arrived after an apply: it pops. */
  popCurrent: boolean;
  checked: boolean;
  /** Counts picks of this tile; each one replays the icon. */
  playKey: number;
  /** The radio group's name: one per picker, so two pickers on a page stay apart. */
  group?: string;
  className?: string;
  style?: CSSProperties;
  onSelect: (preset: string) => void;
}

/**
 * One plan as a radio card: its icon and name, its limits, what it includes and its footer rule. The
 * current plan has an accent border and a badge; the pick has the ring. Explanations live in Compare.
 */
export function PlanTile({
  plan,
  isCurrent,
  popCurrent,
  checked,
  playKey,
  group,
  className,
  style,
  onSelect,
}: PlanTileProps) {
  const id = useId();
  const nameId = `${id}-name`;
  const factsId = `${id}-facts`;
  const currentId = `${id}-current`;
  const Icon = planIcon(plan.preset);
  const view: PlanView = viewOfValues(plan.values);
  return (
    <div className={cn('plan-tile relative flex', className)} style={style}>
      <div
        data-plan-tile={plan.preset}
        className={cn(
          'plan-face relative flex w-full flex-col gap-4 rounded-xl border bg-surface-raised p-4 wl-colors dark:shadow-(--wl-edge)',
          isCurrent ? 'border-accent' : 'border-border-strong hover:border-fg-muted',
          checked && 'bg-accent-subtle',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
        )}
      >
        <input
          id={id}
          type="radio"
          name={group ?? id}
          value={plan.preset}
          checked={checked}
          onChange={() => onSelect(plan.preset)}
          aria-labelledby={nameId}
          aria-describedby={isCurrent ? `${factsId} ${currentId}` : factsId}
          className="sr-only"
        />
        <span aria-hidden data-on={checked || undefined} className="plan-ring" />
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className={cn(
              'inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-sunken wl-colors',
              checked || isCurrent ? 'text-accent-fg' : 'text-fg-muted',
            )}
          >
            <span
              key={playKey}
              data-plan={plan.preset}
              data-play={playKey > 0 || undefined}
              className="plan-icon inline-flex"
            >
              <Icon className="size-5" />
            </span>
          </span>
          <label
            id={nameId}
            htmlFor={id}
            className="min-w-0 flex-1 cursor-pointer break-words text-base font-semibold text-fg-strong after:absolute after:inset-0 after:rounded-xl after:content-['']"
          >
            {plan.label}
          </label>
          <ChoiceMark checked={checked} kind="radio" />
          {isCurrent ? (
            <Badge
              id={currentId}
              tone="accent"
              className={cn(
                'absolute -top-2.5 right-3 bg-surface-raised',
                popCurrent && 'plan-pop',
              )}
            >
              {PLAN_COPY.current}
            </Badge>
          ) : null}
        </div>
        <div id={factsId} className="flex flex-1 flex-col gap-4">
          <p className="plan-brief text-sm text-fg-muted">{planBrief(view.limits)}</p>
          <div className="plan-facts flex flex-col gap-4">
            <LimitList rows={view.limits} />
            <FeatureChecklist items={view.features} />
          </div>
        </div>
        <div className="plan-facts">
          <FooterRow level={view.footer} />
        </div>
      </div>
    </div>
  );
}
