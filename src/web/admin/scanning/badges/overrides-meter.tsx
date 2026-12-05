import { cn } from '@/web/lib/cn.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';

/** Overrides a manager approved this hour, over a 4 px bar that turns amber above 75% of the limit. */
export function OverridesMeter({ used, limit }: { used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  const high = pct > 75;
  return (
    <span className="inline-flex min-w-24 flex-col gap-1" data-testid="overrides-meter">
      <span className={cn('text-xs tabular-nums', high ? 'text-warning' : 'text-fg-muted')}>
        {used} / {limit}
      </span>
      <span
        role="progressbar"
        aria-label={C.overridesLabel}
        aria-valuetext={C.overridesText(used, limit)}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        className="h-1 overflow-hidden rounded-full bg-border"
      >
        <span
          className={cn('block h-full rounded-full', high ? 'bg-warning' : 'bg-accent')}
          style={{ width: `${pct}%` }}
          data-high={high || undefined}
        />
      </span>
    </span>
  );
}
