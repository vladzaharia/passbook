import { type AssuranceLevel, levelRank } from '../../shared/contracts/assurance.ts';
import { ASSURANCE_LEVEL_LABEL } from '../../shared/copy/scan-badges.ts';
import { cn } from '../lib/cn.ts';
import './credential-chip.css';
import './staff-parts.css';

const SIZE = { sm: 16, big: 20 } as const;

/**
 * Sign-in level as four rising bars, then its name. Low is amber, Medium neutral, High accent,
 * Polaris ID violet. `bare` drops the name and keeps the accessible label.
 */
export function LevelGlyph({
  level,
  big = false,
  bare = false,
  className,
}: {
  level: AssuranceLevel;
  big?: boolean;
  bare?: boolean;
  className?: string;
}) {
  const s = big ? SIZE.big : SIZE.sm;
  const filled = levelRank(level) + 1;
  const w = s / 5;
  const label = ASSURANCE_LEVEL_LABEL[level];
  return (
    <span
      className={cn('wl-lg', className)}
      data-level={level}
      data-big={big || undefined}
      role="img"
      aria-label={`Sign-in level: ${label}`}
    >
      <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden>
        {[0, 1, 2, 3].map((i) => {
          const h = 4 + (i * (s - 4)) / 3;
          return (
            <rect
              key={i}
              x={i * (w + w / 3)}
              y={s - h}
              width={w}
              height={h}
              rx={1}
              data-on={i < filled || undefined}
            />
          );
        })}
      </svg>
      {bare ? null : <span aria-hidden>{label}</span>}
    </span>
  );
}
