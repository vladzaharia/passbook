import type { QueryClient } from '@tanstack/react-query';
import { createRouter, type RouterHistory } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { trackCurrentPath } from './lib/current-path.ts';
import { viewTransitionOption } from './lib/motion.ts';
import { guardOfflineChunks } from './lib/offline-routes.ts';
import { parseSearch, stringifySearch } from './lib/search-codec.ts';
import { showStaleOnNavigation, useStaleShown } from './lib/web-build.ts';
import { routeTree } from './routeTree.gen.ts';
import { NotFoundPage, RouteError, StaleApp } from './ui/layout/lazy-error-pages.tsx';
import { SessionEnded } from './ui/session-ended.tsx';

function InnerWrap({ children }: { children: ReactNode }) {
  // A newer web build was seen on a write and a route navigation began: one card, one action.
  const stale = useStaleShown();
  return (
    <>
      {stale ? <StaleApp /> : children}
      <SessionEnded />
    </>
  );
}

export function createAppRouter(options: { queryClient: QueryClient; history?: RouterHistory }) {
  const router = createRouter({
    routeTree,
    history: options.history,
    parseSearch,
    stringifySearch,
    context: { queryClient: options.queryClient },
    defaultPreload: 'intent',
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFoundPage,
    scrollRestoration: true,
    defaultViewTransition: viewTransitionOption(),
    // Inside the router, so its Sign in can pass the unsaved-changes blocker.
    InnerWrap,
  });
  router.subscribe('onBeforeNavigate', (e) => e.pathChanged && showStaleOnNavigation());
  guardOfflineChunks(Object.values(router.routesById));
  trackCurrentPath(() => router.state.location.pathname);
  return router;
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
