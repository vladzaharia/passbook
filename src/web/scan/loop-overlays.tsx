import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import type { ScanApi } from './api/scan-api.ts';
import type { useTagUi } from './assign/use-tag-ui.tsx';
import { tagExtraActions } from './loop-screen.tsx';
import type { MachineEvent } from './machine/access-events.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import { ScanOverlays, type ScanPanel } from './ui/scan-overlays.tsx';

/** The loop's lookup sheet, panels, pass inspector and camera error, wired to the loop's state. */
export function LoopOverlays(o: {
  session: ScanSession;
  api: ScanApi;
  runtime: ScanRuntime;
  tags: ReturnType<typeof useTagUi>;
  sheet: boolean;
  panel: ScanPanel;
  pass: PassInspection | null;
  open: (next: boolean) => void;
  showPanel: (value: ScanPanel) => void;
  shiftStart: number;
  cameraError: string;
  setCameraError: (e: string) => void;
  setPass: (p: PassInspection | null) => void;
  dispatch: (e: MachineEvent) => void;
}) {
  const { session, api, runtime, tags, sheet, panel, pass, open, showPanel } = o;
  const scanner = session.scanner;
  return (
    <ScanOverlays
      allowPeople={scanner?.settings.lookup ?? true}
      onPass={tags.lookupPass}
      sessionTotals={session.staff?.role === 'manager' && Boolean(session.workspace)}
      orgId={session.principal === 'admin' ? session.admin?.orgs[0]?.id : undefined}
      timeZone={session.event?.timeZone}
      where={scanner?.name ?? ''}
      extraActions={tagExtraActions(tags.addTag)}
      eventNote={session.event?.note}
      reentry={session.event?.reentry ?? false}
      {...{ sheet, panel, pass, api, runtime, open, showPanel }}
      closePass={() => {
        o.setPass(null);
        o.dispatch({ type: 'overlay', open: null });
      }}
      shiftStart={o.shiftStart}
      cameraError={o.cameraError}
      clearError={() => o.setCameraError('')}
    />
  );
}
