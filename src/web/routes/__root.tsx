import { createRootRouteWithContext, Outlet, useRouterState } from '@tanstack/react-router';
import { Fragment, lazy, type ReactNode, useRef } from 'react';
import { isWorkbenchPath } from '@/shared/workbench.ts';
import { useStaleBuild } from '../lib/build-id.ts';
import { isAdminPath, isKnownPortalPath, isPublicPath, requireSession } from '../lib/guards.ts';
import { RouteAnnouncer, SkipLink } from '../lib/route-focus.tsx';
import type { RouterContext } from '../lib/router-context.ts';
import { useSession } from '../lib/session.ts';
import { ChunkBoundary } from '../ui/layout/chunk-boundary.tsx';
import { StaleAppPage, StandaloneError } from '../ui/layout/lazy-error-pages.tsx';
import { Skeleton } from '../ui/skeleton.tsx';
import { StepUpGate } from '../ui/step-up-gate.tsx';

/**
 * The holder and bare shells (menubar, account menu, copy, icons) are their own chunk, fetched
 * from the first line of the entry in parallel with the route's chunk and not part of the initial load.
 */
const layouts = import('../ui/layout/root-layouts.tsx');
const PortalLayout = lazy(() => layouts.then((m) => ({ default: m.PortalLayout })));
const BareLayout = lazy(() => layouts.then((m) => ({ default: m.BareLayout })));

/** Discard state and initial-data seeds when the authenticated principal changes. */
export function PrincipalBoundary({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const key = session?.authenticated
    ? `user:${session.user.id}`
    : session
      ? 'anonymous'
      : 'session-pending';
  return <Fragment key={key}>{children}</Fragment>;
}

/**
 * Picks the shell by path. Admin and the Workbench bring their own layout (routes/admin/route.tsx,
 * routes/workbench/route.tsx); the Workbench also its own skip links and announcement queue.
 */
function RootComponent() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const href = useRouterState({ select: (s) => s.location.href });
  const stale = useStaleBuild();
  // A newer build answered: the page the person is on stays; the next navigation is the stale-app card.
  const seen = useRef<string | null>(null);
  if (!stale) seen.current = null;
  else if (seen.current === null) seen.current = href;
  if (stale && seen.current !== href) return <StaleAppPage />;
  const workbench = isWorkbenchPath(pathname);
  return (
    <PrincipalBoundary>
      {workbench ? null : (
        <>
          <SkipLink />
          <RouteAnnouncer />
        </>
      )}
      <StepUpGate />
      {isAdminPath(pathname) || workbench ? (
        <Outlet />
      ) : (
        <ChunkBoundary fallback={<RootPending />}>
          {isPublicPath(pathname) || !isKnownPortalPath(pathname) ? (
            <BareLayout />
          ) : (
            <PortalLayout />
          )}
        </ChunkBoundary>
      )}
    </PrincipalBoundary>
  );
}

/**
 * Held while the session is fetched: a neutral page, never a blank one or the anonymous state of
 * the page behind it. Only past 150 ms, so a quick answer shows no flash.
 */
export function RootPending() {
  return (
    <div role="status" aria-busy className="grid min-h-dvh place-items-center bg-surface-page p-6">
      <span className="sr-only">Loading</span>
      <Skeleton className="aspect-[320/460] w-full max-w-[22rem] rounded-xl" />
    </div>
  );
}

export const Route = createRootRouteWithContext<RouterContext>()({
  beforeLoad: async ({ context, location }) => {
    if (isAdminPath(location.pathname) || isPublicPath(location.pathname)) return;
    // Unknown URLs fall through to the 404 page, which offers Sign in when signed out.
    if (!isKnownPortalPath(location.pathname)) return;
    await requireSession(context.queryClient, location.href);
  },
  component: RootComponent,
  pendingComponent: RootPending,
  pendingMs: 150,
  errorComponent: StandaloneError,
});
