import { Outlet, useRouterState } from '@tanstack/react-router';
import { useLayoutEffect } from 'react';
import { markOutletHeld } from '../../lib/motion.ts';
import { SkeletonRows } from '../skeleton.tsx';

/**
 * The page outlet of a layout. The router commits a navigation in a React transition and keeps the
 * old page painted until the next route's chunk and loader resolve (a Suspense boundary that has
 * already shown content never falls back inside a transition, so pendingMs and pendingComponent
 * cannot help). Here the page is hidden the moment the path changes and a kit skeleton stands in,
 * so no frame of the old page follows the click. The hidden page stays mounted: its state, the
 * unsaved-changes blocker and the scroll position the router saved at the click are untouched.
 * It stays laid out (invisible, not display:none) so the scroll the router restores on Back and
 * Forward, which runs before React renders the next page, still has its height to land in. The
 * skeleton overlays it, hidden from assistive tech (RouteAnnouncer speaks the arrival). A
 * navigation that showed the skeleton skips the view transition, whose slide would start from it.
 * A search-only change (filters, tabs) keeps the page as it is.
 */
export function RouteOutlet() {
  const swapping = useRouterState({
    select: (s) =>
      s.resolvedLocation !== undefined && s.location.pathname !== s.resolvedLocation.pathname,
  });
  useLayoutEffect(() => {
    markOutletHeld(swapping);
  }, [swapping]);
  return (
    <div className="relative">
      <div className={swapping ? 'invisible' : 'contents'} inert={swapping}>
        <Outlet />
      </div>
      {swapping ? (
        <div aria-hidden="true" className="absolute inset-x-0 top-0">
          <SkeletonRows rows={6} label="Loading" />
        </div>
      ) : null}
    </div>
  );
}
