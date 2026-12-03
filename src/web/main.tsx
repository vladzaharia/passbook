import './lib/setup-code-capture.ts';
import { RouterProvider } from '@tanstack/react-router';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import './pass-card/barcode-loader.ts';
import { installChunkReload } from './lib/chunk-reload.ts';
import { installInputModality } from './lib/input-modality.ts';
import { AppProviders } from './lib/providers.tsx';
import { createQueryClient } from './lib/query-client.ts';
import { createAppRouter } from './router.tsx';
import './styles/app.css';

// zod's JIT probes new Function(), which the CSP (no unsafe-eval) reports on every page.
z.config({ jitless: true });

installInputModality();

installChunkReload();

const queryClient = createQueryClient();
const router = createAppRouter({ queryClient });

// Dev and e2e builds only: `import.meta.env.DEV` is false in a production build, so the branch and
// the dynamic import are removed and the page is in no chunk.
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
  </StrictMode>,
);
