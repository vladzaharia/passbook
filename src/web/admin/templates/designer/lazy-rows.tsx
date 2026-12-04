import { lazy, Suspense, useMemo, useState } from 'react';
import type { IssueRow } from './issue-rows.tsx';
import { IssueRowsSkeleton } from './issue-skeleton.tsx';
import { LoadBoundary } from './load-boundary.tsx';

type Load = () => Promise<{ IssueRows: typeof import('./issue-rows.tsx').IssueRows }>;

const loadRows: Load = () => import('./issue-rows.tsx');

/** The rows load on demand; a failed load can be tried again with a fresh import. */
export function LazyIssueRows({
  rows,
  load = loadRows,
}: {
  rows: readonly IssueRow[];
  load?: Load;
}) {
  const [attempt, setAttempt] = useState(0);
  // React.lazy keeps a rejected import, so a retry builds a new lazy component.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the reset key
  const Rows = useMemo(
    () => lazy(() => load().then((m) => ({ default: m.IssueRows }))),
    [load, attempt],
  );
  const shapes = rows.map((r) => ({
    sub: Boolean(r.target || r.managed),
    fix: Boolean(r.fix),
  }));
  return (
    <LoadBoundary label="Issues" onRetry={() => setAttempt((n) => n + 1)}>
      <Suspense fallback={<IssueRowsSkeleton shapes={shapes} />}>
        {rows.length > 0 ? <Rows rows={rows} /> : <ul className="grid gap-1" />}
      </Suspense>
    </LoadBoundary>
  );
}
