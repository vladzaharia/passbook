import { lazy, Suspense } from 'react';
import type { QueryFailedProps } from './query-failed.tsx';
import { Skeleton } from './skeleton.tsx';

const Impl = lazy(() => import('./query-failed.tsx').then((m) => ({ default: m.QueryFailed })));

/** QueryFailed for a bundle that cannot carry the state view and its art up front (the Workbench kit). */
export function QueryFailedLazy(props: QueryFailedProps) {
  return (
    <Suspense fallback={<Skeleton className="h-24 w-full" />}>
      <Impl {...props} />
    </Suspense>
  );
}
