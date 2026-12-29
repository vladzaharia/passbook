import { lazy, Suspense, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import type { CallManagerHandle } from '../help/use-call-manager.ts';
import { TrayContainer } from '../ui/tray-container.ts';
import type { VisitController } from './visit-controller.ts';
import './visit-host.css';

const VisitPanel = lazy(() => import('./visit-panel.tsx').then((m) => ({ default: m.VisitPanel })));

export function VisitHost({
  visit,
  api,
  manager,
  canApprove = false,
}: {
  canApprove?: boolean;
  visit: VisitController;
  api: ScanApi;
  manager?: CallManagerHandle | undefined;
}) {
  const screen = useSyncExternalStore(visit.subscribe, visit.snapshot);
  const ref = useRef<HTMLDialogElement>(null);
  const active = !!screen;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !active) return;
    dialog.showModal();
    const intercept = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (dialog.querySelector('[data-scan-tray]')) return;
        event.preventDefault();
        visit.cancel();
      }
      // Safari uses Option-Tab to reach buttons. Keep navigation inside the native dialog.
      if (event.ctrlKey || event.metaKey || (event.altKey && event.key !== 'Tab'))
        event.preventDefault();
      event.stopPropagation();
    };
    // The operator's shortcuts are global, even when all of the underlying controls are inert.
    window.addEventListener('keydown', intercept, true);
    const cancel = () => visit.cancel();
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('offline', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('offline', cancel);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('keydown', intercept, true);
      dialog.close();
    };
  }, [visit, active]);
  if (!screen) return null;
  return (
    <dialog
      ref={ref}
      className="scan-visit"
      aria-label="Check-in"
      onCancel={(event) => {
        event.preventDefault();
        visit.cancel();
      }}
    >
      <Suspense fallback={<span role="status">Checking…</span>}>
        <TrayContainer.Provider value={ref}>
          <VisitPanel
            canApprove={canApprove}
            manager={manager}
            api={api}
            visit={visit}
            screen={screen}
          />
        </TrayContainer.Provider>
      </Suspense>
    </dialog>
  );
}
