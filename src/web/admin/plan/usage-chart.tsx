import type { UsageDaily } from '@/shared/contracts/usage.ts';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
import { Skeleton } from '@/web/ui/index.ts';
import { LineChart, type Point } from '../overview/chart.tsx';

/** Days are labelled by date, so each point sits at noon UTC: the same date in every zone. */
const pointsOf = (daily: UsageDaily): Point[] =>
  daily.days.map((d) => {
    const [y = 0, m = 1, day = 1] = d.day.split('-').map(Number);
    return { t: Date.UTC(y, m - 1, day, 12), v: d.value };
  });

/** Live passes by day this period. The same height while it loads, so nothing jumps. */
export function UsageChart({ daily }: { daily: UsageDaily | null | undefined }) {
  if (daily === undefined) return <Skeleton className="h-[7.25rem]" />;
  return (
    <LineChart
      gauge
      title={`${COPY.row.livePasses} · ${COPY.busiestDay}`}
      range="30d"
      points={daily ? pointsOf(daily) : []}
      unavailable={daily === null}
    />
  );
}
