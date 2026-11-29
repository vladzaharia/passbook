import { createFileRoute, Navigate, Outlet } from '@tanstack/react-router';
import { useEffect } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { useOrgScope } from '../../../lib/org-filter.tsx';
import { canUseAllScope, readablePassOrgs } from '../../../lib/org-lists.ts';
import { ALL, orgPath } from '../../../lib/scope.ts';
import { enterScope } from '../../../lib/scope-store.ts';
import { Button } from '../../../ui/button.tsx';
import { SkeletonRows } from '../../../ui/skeleton.tsx';
import { StateView } from '../../../ui/state-view.tsx';

/**
 * The All scope needs `passes:read` in two or more organizations. Below that it sends the
 * person to the one organization left, or to the chooser; the server decides each call.
 */
function AllScopeGate() {
  const scope = useOrgScope();
  const allowed = !scope.isLoading && !scope.isError && canUseAllScope(scope.memberships);
  useEffect(() => {
    if (allowed) enterScope(ALL);
  }, [allowed]);
  if (scope.isLoading) return <SkeletonRows label="Loading organization access" />;
  if (scope.isError) {
    return (
      <StateView
        size="panel"
        state="failed"
        alert
        title={STATE_COPY.errorTitle}
        line="Organization access did not load."
        action={
          <Button variant="outline" size="sm" onClick={() => void scope.refetch()}>
            {STATE_COPY.retry}
          </Button>
        }
      />
    );
  }
  if (!allowed) {
    // One readable organization left: its Passes. None: the chooser.
    const [only, ...more] = readablePassOrgs(scope.memberships);
    const to = only && more.length === 0 ? orgPath(only.orgId, '/passes') : '/admin';
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}

export const Route = createFileRoute('/admin/all')({
  component: AllScopeGate,
});
