import { lazy, Suspense, useEffect } from 'react';
import { Dialog, DialogContent } from '../../ui/dialog.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import type { Action, PassInspection } from '../result/pass-inspector.tsx';
import { READER_TIPS } from './scan-menu.tsx';

const LookupSheet = lazy(() =>
  import('../lookup/lookup-sheet.tsx').then((m) => ({ default: m.LookupSheet })),
);
const PassInspector = lazy(() =>
  import('../result/pass-inspector.tsx').then((m) => ({ default: m.PassInspector })),
);
const ShiftSheet = lazy(() => import('./shift-sheet.tsx').then((m) => ({ default: m.ShiftSheet })));
/** `queue` is This shift, scrolled to what is waiting to sync. */
export type ScanPanel = 'shift' | 'end' | 'queue' | 'tips' | null;
export function ScanOverlays({
  sheet,
  panel,
  pass,
  api,
  runtime,
  open,
  showPanel,
  closePass,
  shiftStart,
  cameraError,
  clearError,
  orgId,
  timeZone,
  where,
  eventNote,
  reentry = false,
  extraActions,
  allowPeople,
  sessionTotals,
  onPass,
  look = false,
}: {
  sheet: boolean;
  panel: ScanPanel;
  pass: PassInspection | null;
  api: ScanApi;
  runtime: ScanRuntime;
  open: (sheet: boolean) => void;
  showPanel: (panel: ScanPanel) => void;
  closePass: () => void;
  shiftStart: number;
  cameraError: string;
  clearError: () => void;
  orgId?: string;
  timeZone?: string;
  where?: string;
  eventNote?: string | null | undefined;
  reentry?: boolean;
  extraActions?: Action[];
  allowPeople: boolean;
  sessionTotals: boolean;
  /** Assign mode: Look up picks a pass for the tag instead of checking it in. */
  onPass?: ((passId: string) => void) | null;
  /** Look up is on: a pick opens the record; it never checks anyone in. */
  look?: boolean;
}) {
  const { state } = useScanMachine();
  // The queue line's View must open with no connection: the sheet's chunk is fetched while there is one.
  useEffect(() => {
    import('./shift-sheet.tsx').catch((error: unknown) => void error);
  }, []);
  return (
    <>
      <Suspense fallback={null}>
        {sheet ? (
          <LookupSheet
            orgId={orgId}
            timeZone={timeZone}
            open={sheet}
            allowPeople={allowPeople}
            reentry={reentry}
            api={api}
            onClose={() => open(false)}
            onCheckIn={(card, actionId) => {
              open(false);
              if (look) runtime.emit({ method: 'manual', passId: card.passId });
              else runtime.checkIn(card, actionId);
            }}
            {...(onPass
              ? {
                  onPass: (passId: string) => {
                    open(false);
                    onPass(passId);
                  },
                }
              : {})}
            onCode={(code) => {
              open(false);
              runtime.emit({ method: 'manual', code });
            }}
            {...(state.posture === 'door' || look
              ? {
                  onGo: (passId: string) => {
                    open(false);
                    runtime.emit({ method: 'manual', passId });
                  },
                }
              : {})}
          />
        ) : null}
        {pass ? (
          <PassInspector
            api={api}
            orgId={orgId}
            timeZone={timeZone}
            where={where ?? ''}
            eventNote={eventNote}
            {...(extraActions ? { extraActions } : {})}
            inspection={pass}
            onClose={closePass}
          />
        ) : null}
        {panel === 'shift' || panel === 'end' || panel === 'queue' ? (
          <ShiftSheet
            open
            ending={panel === 'end'}
            {...(panel === 'queue' ? { focus: 'queue' as const } : {})}
            api={api}
            since={shiftStart}
            sessionTotals={sessionTotals}
            pending={state.unsure.length + state.queue.pending}
            counts={state.counts}
            onEnding={() => showPanel('end')}
            offline={{
              state: state.offline,
              queue: state.queue,
              onSync: runtime.syncNow,
              rows: runtime.queueRows,
              units: runtime.units?.(),
            }}
            onClose={() => showPanel(null)}
            onEnd={() => location.reload()}
          />
        ) : null}
      </Suspense>
      <Dialog
        open={panel === 'tips' || Boolean(cameraError)}
        onOpenChange={(value) => {
          if (!value) {
            showPanel(null);
            clearError();
          }
        }}
      >
        <DialogContent title={cameraError ? 'Camera' : 'Reader tips'} size="sm">
          {cameraError ? (
            <p>{cameraError}</p>
          ) : (
            <ol className="list-decimal space-y-3 pl-5">
              {READER_TIPS.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
