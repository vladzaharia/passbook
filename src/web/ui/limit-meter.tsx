import { cn } from '../lib/cn.ts';
import { formatCount } from '../lib/format.ts';
import { buttonVariants } from './button-variants.ts';
import { ErrorLine } from './error-line.tsx';
import { PlanIcon } from './plan-icon.tsx';

/** "4 of 10 console users" over a 4 px bar; full turns danger and offers Upgrade to those who can manage the plan. */
export function LimitMeter({
  used,
  limit,
  noun,
  plan,
  upgradeHref,
  error,
}: {
  used: number;
  limit: number;
  noun: { one: string; other: string };
  plan?: { id: string; name: string } | undefined;
  /** Only when the viewer can manage the plan. */
  upgradeHref?: string | undefined;
  /** Shown when full. */
  error?: string | undefined;
}) {
  const full = used >= limit;
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          'flex flex-col gap-1.5 rounded-lg border px-3 py-2.5',
          full ? 'border-danger bg-danger-subtle' : 'border-border bg-surface-sunken',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
          <span>
            <b className={cn('font-semibold', full ? 'text-danger' : 'text-fg-strong')}>
              {formatCount(used)} of {formatCount(limit)} {limit === 1 ? noun.one : noun.other}
            </b>
            {plan ? (
              <>
                {' · '}
                <span className="inline-flex items-center gap-1 align-middle">
                  <PlanIcon id={plan.id} className="size-4" />
                  {plan.name}
                </span>
              </>
            ) : null}
          </span>
          {full && upgradeHref ? (
            <a href={upgradeHref} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Upgrade →
            </a>
          ) : null}
        </div>
        <div
          role="progressbar"
          aria-label={noun.other}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
          className="h-1 overflow-hidden rounded-full bg-border"
        >
          <div
            className={cn('h-full rounded-full', full ? 'bg-danger' : 'bg-accent')}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
      {full && error ? <ErrorLine>{error}</ErrorLine> : null}
    </div>
  );
}
