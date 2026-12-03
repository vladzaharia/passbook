import './lib/setup-code-capture.ts';
import { RouterProvider } from '@tanstack/react-router';
<<<<<<< HEAD
import { createElement, lazy, StrictMode, Suspense } from 'react';
||||||| 00bb1bf35
import { StrictMode } from 'react';
=======
import { lazy, StrictMode, Suspense } from 'react';
>>>>>>> origin/wp/R6a-print-mode
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import './pass-card/barcode-loader.ts';
import { installChunkReload } from './lib/chunk-reload.ts';
import { installInputModality } from './lib/input-modality.ts';
import { AppProviders } from './lib/providers.tsx';
import { createQueryClient } from './lib/query-client.ts';
import { sessionQuery } from './lib/session.ts';
import { setStepUpSession } from './lib/step-up.ts';
import { createAppRouter } from './router.tsx';
import './styles/app.css';

// zod's JIT probes new Function(), which the CSP (no unsafe-eval) reports on every page.
z.config({ jitless: true });

installInputModality();

installChunkReload();

const queryClient = createQueryClient();
setStepUpSession({
  read: () => queryClient.getQueryData<SessionResponse>(sessionQuery.queryKey),
  refetch: () => queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 }),
});
const router = createAppRouter({ queryClient });

<<<<<<< HEAD
// Dev and e2e builds only: the branch and the dynamic import are removed from a production build.
const visualGallery =
  (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') &&
  new URLSearchParams(location.search).get('visual') === 'blueprint-gallery'
    ? lazy(() =>
        import('./admin/blueprints/visual-gallery.tsx').then((m) => ({
          default: m.BlueprintGalleryVisual,
||||||| 00bb1bf35
=======
// Dev and e2e builds only: `import.meta.env.DEV` is false in a production build, so the branch and
// the dynamic import are removed and the page is in no chunk.
const visualPrint =
  (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') &&
  new URLSearchParams(location.search).get('visual') === 'print-designer'
    ? lazy(() =>
        import('./admin/templates/designer/visual-print.tsx').then((m) => ({
          default: m.PrintDesignerVisual,
>>>>>>> origin/wp/R6a-print-mode
        })),
      )
    : null;

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
<<<<<<< HEAD
    {visualGallery ? (
      <Suspense fallback={null}>{createElement(visualGallery)}</Suspense>
    ) : (
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    )}
||||||| 00bb1bf35
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>
=======
    <AppProviders queryClient={queryClient}>
      {visualPrint ? (
        <Suspense fallback={null}>
          {(() => {
            const Visual = visualPrint;
            return <Visual />;
          })()}
        </Suspense>
      ) : (
        <RouterProvider router={router} />
      )}
    </AppProviders>
>>>>>>> origin/wp/R6a-print-mode
  </StrictMode>,
);
