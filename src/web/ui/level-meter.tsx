import { type AssuranceLevel, levelRank } from '../../shared/contracts/assurance.ts';
import { ASSURANCE_LEVEL_LABEL } from '../../shared/copy/scan-badges.ts';
import { cn } from '../lib/cn.ts';
import './credential-chip.css';

/** Four bars and the level's name: Low fills one (warn), Medium two, High three, Polaris ID four. */
export function LevelMeter({
  level,
  compact = false,
  className,
}: {
  level: AssuranceLevel;
  compact?: boolean;
  className?: string;
}) {
  const filled = levelRank(level) + 1;
  return (
    <span
      className={cn('wl-level', className)}
      data-level={level}
      data-compact={compact || undefined}
      data-testid="level-meter"
    >
      <span aria-hidden className="wl-level-bars">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} data-on={i < filled || undefined} />
        ))}
      </span>
      {ASSURANCE_LEVEL_LABEL[level]}
    </span>
  );
}
