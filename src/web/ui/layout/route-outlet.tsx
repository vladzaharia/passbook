import { Outlet, useRouterState } from '@tanstack/react-router';
import { SkeletonRows } from '../skeleton.tsx';

/**
 * The page outlet of a layout. The router commits a navigation in a React transition and keeps the
 * old page painted until the next route's chunk and loader resolve (a Suspense boundary that has
 * already shown content never falls back inside a transition, so pendingMs and pendingComponent
 * cannot help). Here the page is hidden the moment the path changes and a kit skeleton stands in,
 * so no frame of the old page follows the click. The hidden page stays mounted: its state, the
 * unsaved-changes blocker and the scroll position the router saved at the click are untouched.
 * A search-only change (filters, tabs) keeps the page as it is.
 */
export function RouteOutlet() {
  const swapping = useRouterState({
    select: (s) =>
      s.resolvedLocation !== undefined && s.location.pathname !== s.resolvedLocation.pathname,
  });
  return (
    <>
      <div className={swapping ? 'hidden' : 'contents'} inert={swapping}>
        <Outlet />
      </div>
      {swapping ? <SkeletonRows rows={6} label="Loading" /> : null}
    </>
  );
}
