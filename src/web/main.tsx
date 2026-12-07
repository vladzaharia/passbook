import './lib/setup-code-capture.ts';
import { RouterProvider } from '@tanstack/react-router';
import { createElement, lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import './pass-card/barcode-loader.ts';
import { observeWrites } from './lib/api.ts';
import { installChunkReload } from './lib/chunk-reload.ts';
import { isAdminPath } from './lib/guards.ts';
import { installInputModality } from './lib/input-modality.ts';
import { isNativeApp } from './lib/native-app.ts';
import { AppProviders } from './lib/providers.tsx';
import { createQueryClient } from './lib/query-client.ts';
import { sessionQuery } from './lib/session.ts';
import { setStepUpSession } from './lib/step-up.ts';
import { noteWebBuild } from './lib/web-build.ts';
import { createAppRouter } from './router.tsx';
import { BuddyMotionProvider } from './ui/buddy-motion-provider.tsx';
import './styles/app.css';

// zod's JIT probes new Function(), which the CSP (no unsafe-eval) reports on every page.
z.config({ jitless: true });

installInputModality();

installChunkReload();
observeWrites((headers) => noteWebBuild(headers));
// The Console shows no stage; everywhere else the offline card is warmed at idle (its own chunk).
if (!isAdminPath(location.pathname))
  void import('./ui/error-stage/prefetch.ts').then((m) => m.prefetchOfflineCard());

const queryClient = createQueryClient();
setStepUpSession({
  read: () => queryClient.getQueryData<SessionResponse>(sessionQuery.queryKey),
  refetch: () => queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 }),
});
// Lazy: keeps step-up-window out of the entry chunk for browsers.
if (isNativeApp()) void import('./lib/step-up-native.ts').then((m) => m.installNativeStepUp());
const router = createAppRouter({ queryClient });

// Dev and e2e builds only: `import.meta.env.DEV` is false in a production build, so each branch and
// its dynamic import are removed and neither page is in a chunk.
const visualGallery =
  (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') &&
  new URLSearchParams(location.search).get('visual') === 'blueprint-gallery'
    ? lazy(() =>
        import('./admin/blueprints/visual-gallery.tsx').then((m) => ({
          default: m.BlueprintGalleryVisual,
        })),
      )
    : null;
const visualPrint =
  (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') &&
  new URLSearchParams(location.search).get('visual') === 'print-designer'
    ? lazy(() =>
        import('./admin/templates/designer/visual-print.tsx').then((m) => ({
          default: m.PrintDesignerVisual,
        })),
      )
    : null;

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    {visualGallery ? (
      <Suspense fallback={null}>{createElement(visualGallery)}</Suspense>
    ) : (
      <AppProviders queryClient={queryClient}>
        <BuddyMotionProvider>
          {visualPrint ? (
            <Suspense fallback={null}>{createElement(visualPrint)}</Suspense>
          ) : (
            <RouterProvider router={router} />
          )}
        </BuddyMotionProvider>
      </AppProviders>
    )}
  </StrictMode>,
);
