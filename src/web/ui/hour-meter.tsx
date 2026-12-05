import type { CSSProperties } from 'react';
import { cn } from '../lib/cn.ts';
import './staff-parts.css';

const toneOf = (used: number, limit: number) =>
  used >= limit ? 'full' : limit > 0 && used / limit >= 0.75 ? 'warn' : 'ok';

/**
 * Overrides used this hour against the limit: a fill, a notch at 75% and the count. Teal while
 * easy, amber from the notch, red when full. `big` adds the headline count and the tick row;
 * `reset` (only when known) sits at the right of it.
 */
export function HourMeter({
  used,
  limit,
  big = false,
  label = 'Overrides this hour',
  reset,
  className,
}: {
  used: number;
  limit: number;
  big?: boolean;
  label?: string;
  reset?: string | undefined;
  className?: string;
}) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  const track = (
    <span className="wl-hm-track" aria-hidden>
      <span className="wl-hm-fill" style={{ '--p': `${pct}%` } as CSSProperties} />
    </span>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a styled track, not the native meter
    <span
      className={cn('wl-hm', className)}
      data-tone={toneOf(used, limit)}
      data-big={big || undefined}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      aria-valuetext={`${used} of ${limit}`}
      aria-label={label}
    >
      {big ? (
        <>
          <span className="wl-hm-n" aria-hidden>
            {used}
            <small> / {limit}</small>
          </span>
          {track}
          <span className="wl-hm-ticks" aria-hidden>
            <span>{label}</span>
            <span>{reset ?? ''}</span>
          </span>
        </>
      ) : (
        <>
          {track}
          <span className="wl-hm-n" aria-hidden>
            {used}
            <small>/{limit}</small>
          </span>
        </>
      )}
    </span>
  );
}
