import { Skeleton } from '../../../ui/index.ts';
import { ISSUE_FIX, type IssueShape, IssueShell } from './issue-shell.tsx';

/** One placeholder per row, in the row's own shape, so the list does not move when the words arrive. */
export function IssueRowsSkeleton({ shapes }: { shapes: readonly IssueShape[] }) {
  return (
    <ul aria-hidden className="grid gap-1">
      {shapes.map((s, i) => (
        <IssueShell
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
          key={i}
          icon={<Skeleton className="size-4 shrink-0" />}
          title={<Skeleton className="h-5 w-3/4" />}
          sub={s.sub ? <Skeleton className="h-4 w-1/3" /> : null}
          fix={s.fix ? <Skeleton className={`${ISSUE_FIX} w-28`} /> : null}
        />
      ))}
    </ul>
  );
}
