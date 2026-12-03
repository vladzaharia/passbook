import { Skeleton } from '@/web/ui/index.ts';
import type { Status } from '../states.tsx';
import { AppCard } from './app-card.tsx';
import { ConnectionCard } from './connection-card.tsx';
import { IssuesCard } from './issues-card.tsx';
import { SignupCard } from './signup-card.tsx';

/** Skeletons the size of the cards, so the page does not jump when the status arrives. */
export function OverviewSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-6">
        <Skeleton className="h-28 rounded-lg" />
        <Skeleton className="h-96 rounded-lg" />
      </div>
      <div className="flex flex-col gap-6">
        <Skeleton className="h-60 rounded-lg" />
        <Skeleton className="h-60 rounded-lg" />
      </div>
    </div>
  );
}

/** Two columns from 1024 px: issues and connection, then the sign-in app and sign-up. One column below. */
export function Overview({
  status,
  checkedAt,
  onSetup,
}: {
  status: Status;
  checkedAt: number;
  onSetup: () => void;
}) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <IssuesCard status={status} onSetup={onSetup} />
        <ConnectionCard status={status} checkedAt={checkedAt} />
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <AppCard status={status} onSetup={onSetup} />
        <SignupCard status={status} />
      </div>
    </div>
  );
}
