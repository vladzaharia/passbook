import { QueryClient } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { reviewHash, takeIdScan } from '../admin/users/review/handoff.ts';
import { installChunkReload } from '../lib/chunk-reload.ts';
import { CoreProviders } from '../lib/core-providers.tsx';
import { installInputModality } from '../lib/input-modality.ts';
import { setStepUpSession } from '../lib/step-up.ts';
import { StepUpGate } from '../ui/step-up-gate.tsx';
import '../styles/app.css';
import { platformSessionQuery } from './boot/use-platform-session.ts';
import { applyAppearance, bootAppearance, followAppearance } from './platform/appearance.ts';
import { logNativeCode } from './platform/native-shell-log.ts';
import { ScanApp } from './scan-app.tsx';
import { prefetchScanErrorCard } from './ui/scan-error-card.tsx';

const reviewingIdentity = location.hash === reviewHash;
const IdentityScanPage = lazy(async () => {
  const ticket = takeIdScan();
  const { IdentityScan } = await import('../admin/users/review/identity-scan.tsx');
  return { default: () => <IdentityScan ticket={ticket} /> };
});

const CustomerDisplayPage = lazy(() =>
  import('./customer-display.tsx').then((module) => ({ default: module.CustomerDisplayPage })),
);

// zod's JIT probes new Function(), which the CSP (no unsafe-eval) reports on every page.
z.config({ jitless: true });

installInputModality();
installChunkReload();
// One native connection for the page's life (scanner, customer screen, kiosk); null on the web.
// Loaded after the first paint so its schemas stay out of the first load; the app only speaks after `hello`.
if (!reviewingIdentity && (globalThis as { PassBookNative?: unknown }).PassBookNative) {
  const startBridge = (retry: boolean) =>
    void import('./platform/page-bridge.ts')
      .then((m) => m.connectPageBridge())
      .catch(() => {
        logNativeCode('scan.native_bridge_load_failed');
        // A screen with no reader has nothing else that loads the bridge: try once more.
        if (retry) setTimeout(() => startBridge(false), 2000);
      });
  setTimeout(() => startBridge(true), 0);
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
const customerDisplay = new URLSearchParams(location.search).get('customer-display') === '1';
applyAppearance(bootAppearance(customerDisplay));
const visual =
  (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') &&
  new URLSearchParams(location.search).get('visual') === '1';
const VisualGallery = visual
  ? lazy(() =>
      import('./visual-gallery.tsx').then((module) => ({ default: module.ScanVisualGallery })),
    )
  : null;
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
followAppearance(queryClient);
// The admin's platform session: what "Confirm it's you" checks after a sign-in.
setStepUpSession({
  read: () => queryClient.getQueryData(platformSessionQuery.queryKey),
  refetch: () => queryClient.fetchQuery({ ...platformSessionQuery, staleTime: 0 }),
});
prefetchScanErrorCard();
createRoot(root).render(
  <StrictMode>
    <CoreProviders queryClient={queryClient}>
      {reviewingIdentity ? (
        <Suspense fallback={null}>
          <IdentityScanPage />
        </Suspense>
      ) : visual && VisualGallery ? (
        <Suspense fallback={null}>
          <VisualGallery />
        </Suspense>
      ) : customerDisplay ? (
        <Suspense fallback={null}>
          <CustomerDisplayPage />
        </Suspense>
      ) : (
        <>
          <ScanApp />
          <StepUpGate size="sheet" />
        </>
      )}
    </CoreProviders>
  </StrictMode>,
);
