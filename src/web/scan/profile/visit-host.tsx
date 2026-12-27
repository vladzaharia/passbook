import { lazy, Suspense, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import type { VisitController } from './visit-controller.ts';
import './visit-host.css';

const VisitPanel = lazy(() => import('./visit-panel.tsx').then((m) => ({ default: m.VisitPanel })));

export function VisitHost({ visit, api }: { visit: VisitController; api: ScanApi }) {
  const screen = useSyncExternalStore(visit.subscribe, visit.snapshot);
  const ref = useRef<HTMLDialogElement>(null);
  const active = !!screen;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !active) return;
    dialog.showModal();
    const intercept = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        visit.cancel();
      }
      if (event.ctrlKey || event.metaKey || event.altKey) event.preventDefault();
      event.stopPropagation();
    };
    // The operator's shortcuts are global, even when all of the underlying controls are inert.
    window.addEventListener('keydown', intercept, true);
    const cancel = () => visit.cancel();
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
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
        <VisitPanel api={api} visit={visit} screen={screen} />
      </Suspense>
    </dialog>
  );
}
