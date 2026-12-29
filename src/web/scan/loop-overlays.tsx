import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import type { ScanApi } from './api/scan-api.ts';
import type { useTagUi } from './assign/use-tag-ui.tsx';
import { tagExtraActions } from './loop-screen.tsx';
import type { MachineEvent } from './machine/access-events.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import { ScanOverlays, type ScanPanel } from './ui/scan-overlays.tsx';

type Tags = ReturnType<typeof useTagUi>;

/** The sheets and panels over the loop: lookup, shift, settings, the pass inspector. */
export function LoopOverlays({
  session,
  tags,
  look,
  sheet,
  panel,
  pass,
  api,
  runtime,
  open,
  showPanel,
  shiftStart,
  cameraError,
  setPass,
  dispatch,
  setCameraError,
}: {
  session: ScanSession;
  tags: Tags;
  look: boolean;
  sheet: boolean;
  panel: ScanPanel;
  pass: PassInspection | null;
  api: ScanApi;
  runtime: ScanRuntime;
  open: (next: boolean) => void;
  showPanel: (value: ScanPanel) => void;
  shiftStart: number;
  cameraError: string;
  setPass: (pass: PassInspection | null) => void;
  dispatch: (event: MachineEvent) => void;
  setCameraError: (message: string) => void;
}) {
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
      reentry={!!(session.event?.reentry || session.event?.unitAdmission)}
      look={look}
      {...{ sheet, panel, pass, api, runtime, open, showPanel }}
      closePass={() => {
        setPass(null);
        dispatch({ type: 'overlay', open: null });
      }}
      shiftStart={shiftStart}
      cameraError={cameraError}
      clearError={() => setCameraError('')}
    />
  );
}
