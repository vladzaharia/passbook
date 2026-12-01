import { Button, Skeleton } from '@/web/ui/index.ts';
import { StateView } from '@/web/ui/state-view.tsx';

const ROWS = 14;

/** The matrix's loading shape: a header and rows at the real heights, so nothing jumps on arrival. */
export function MatrixSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading features</span>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="h-9 w-72 max-w-full" />
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-surface-raised">
        <Skeleton className="h-[3.25rem] rounded-none" />
        {Array.from({ length: ROWS }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
          <div key={i} className="flex h-11 items-center gap-3 border-t border-border px-3">
            <Skeleton className="h-4 w-40 max-w-[40%]" />
            <Skeleton className="ml-auto h-4 w-1/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** What the grid shows when the search or the segment leaves no row. */
export function NoRows({
  query,
  filter,
  onClear,
}: {
  query: string;
  filter: 'all' | 'differ' | 'edited';
  onClear: () => void;
}) {
  const searching = query.trim() !== '';
  return (
    <StateView
      size="inline"
      art="passes"
      title={
        searching
          ? `No feature matches “${query.trim()}”.`
          : filter === 'edited'
            ? 'No changes yet.'
            : 'No features differ by plan.'
      }
      action={
        searching ? (
          <Button variant="ghost" onClick={onClear}>
            Clear search
          </Button>
        ) : undefined
      }
    />
  );
}
