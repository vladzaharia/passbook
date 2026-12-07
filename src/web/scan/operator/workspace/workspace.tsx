import { type ReactNode, useMemo, useRef, useState } from 'react';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { ScanBranding, ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { sessionHelpAvailable } from '../../../../shared/contracts/scan-session-help.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Toaster } from '../../../ui/toaster.tsx';
import type { CurrentTemplate } from '../../accepted/model.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { useScanMachine } from '../../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import { scanBrandStyle } from '../../platform/scan-branding.tsx';
import { resultOf } from '../../result/desk.ts';
import type { Announcement } from '../../ui/live-announcer.tsx';
import { LiveAnnouncer } from '../../ui/live-announcer.tsx';
import { isDeskRole, trackedPlace } from '../../ui/place.ts';
import { AcceptedDesk } from '../accepted/accepted-desk.tsx';
import { useCallManager } from '../call-manager/use-call-manager.ts';
import { Floor } from '../floor/floor.tsx';
import { viewsFor } from '../floor/floor-model.ts';
import { RollCallDialogs, useRollControls } from '../floor/roll-call-dialogs.tsx';
import { useFloor } from '../floor/use-floor.ts';
import { useHub } from '../floor/use-hub.ts';
import { useRollMarks } from '../floor/use-roll-marks.ts';
import { RESULT_LIST_ID } from '../lists/search-results.tsx';
import { canCheckInRow, searching } from '../operator-model.ts';
import { useOperator } from '../use-operator.ts';
import { useCamera } from './camera-dock.tsx';
import { OperatorField } from './command-field.tsx';
import { useConsoleTier } from './console-tier.ts';
import { DeskCoachSlot } from './desk-coach-slot.tsx';
import { HelpSheet, shortcutsFor } from './help-sheet.tsx';
import { InputModeContext } from './input-mode.ts';
import { ListBody, searchLine } from './list-body.tsx';
import { recordContext } from './record-context.ts';
import { RecordNav, RecordSlot } from './record-slot.tsx';
import { inNowOf, sessionChip } from './session-state.ts';
import { StatusBar } from './status-bar.tsx';
import { TopBar, undoOf } from './top-bar.tsx';
import { useDeskExits } from './use-desk-exits.ts';
import { useTierFocus } from './use-tier-focus.ts';
import { useWedgeReadiness } from './use-wedge-readiness.ts';
import { useWorkspaceInput } from './use-workspace-input.ts';
import { panelId, tabId, ViewTabs } from './view-tabs.tsx';
import './top-bar.css';
import './command.css';
import './record-pane.css';
import './workspace.css';
import './compact.css';
import '../../ui/scan.css';

export interface WorkspaceProps {
  api: ScanApi;
  runtime: ScanRuntime;
  session: ScanSession;
  counts: ScanCounts;
  branding: ScanBranding | null;
  logoUrl: string | null;
  modeLabel: string;
  /** The device's chips (reader, sync, access, tags) and the test marker, as the capsule shows them. */
  chips: ReactNode;
  testing: ReactNode;
  menu: ReactNode;
  /** A card the record does not draw: a boot, paused, blocked or tag card. A scan's own answer is the record. */
  scanCard: ReactNode;
  /** The tag flow's verbs under its card. */
  dock?: ReactNode;
  announcement: Announcement | null;
  onTitle: () => void;
  /** Open the hub connection. Off in the gallery and in tests, which have no hub. */
  live?: boolean;
  /** The element the runtime's camera reads, for the camera dock. */
  videoRef?: { current: HTMLVideoElement | null };
}

/**
 * The operator's console: a field and a list on the left, the person on the right. Under it the
 * scan machine runs as ever; a scan opens its record without taking the focus from the operator.
 */
export function OperatorWorkspace(props: WorkspaceProps) {
  const { api, runtime, session, counts } = props;
  const desk = isDeskRole(session);
  const tracks = desk && trackedPlace(counts, session.event) !== null;
  const views = useMemo(() => viewsFor({ tracks }), [tracks]);
  const hub = useHub(props.live ?? true);
  const appRef = useRef<HTMLDivElement>(null);
  const input = useWorkspaceInput(session, appRef);
  const { tier, measured } = useConsoleTier(appRef);
  const wide = tier === 'wide';
  const compact = tier === 'compact';
  const op = useOperator({
    api,
    runtime,
    session,
    views,
    poll: { kick: hub.pulses, hubUp: hub.up },
    input,
    compact,
  });
  const { dispatch: machine, now, view: scanView } = useScanMachine();
  const { state, ui } = op;
  const view = ui.view;
  const floor = useFloor({
    api,
    runtime,
    session,
    online: state.online,
    hub,
    tracks,
    wide,
    view,
    onBlocked: (info) => machine({ type: 'fail', key: '', ...info }),
  });
  const callMgr = useCallManager({
    api,
    hub,
    enabled: state.online && session.state === 'ready' && sessionHelpAvailable(session),
  });
  const controls = useRollControls();
  const call = floor.roll.call;
  const isSearching = searching(ui);
  const timeZone = session.workspace?.session.timeZone ?? session.scanner?.timeZone;
  const chip = sessionChip(session);
  const camera = useCamera(op, props.videoRef, !state.focused || state.loop.s === 'paused');
  const { readiness, reader, hideCard, refocus } = useWedgeReadiness(state, runtime);
  const scanCard = hideCard ? null : props.scanCard;
  // A boot or blocked card is a record too: on one column it must show over the list.
  const recordOpen = op.recordOpen || Boolean(scanCard);
  // One pane at a time in compact: the model says which, and the camera (hosted by the record pane)
  // or a boot card brings it forward. From 1024 px both panes are live and `ui.front` is ignored.
  const front = compact
    ? (ui.front === 'record' && recordOpen) || camera.open || Boolean(scanCard)
    : recordOpen;
  const covered = compact && front;
  useDeskExits({ recordOpen: op.recordCommitted, view });
  const coachOnRecord = compact && front;
  op.frontRef.current = front ? 'record' : 'list';
  useTierFocus(measured ? tier : null, front ? 'record' : 'list', input.mode === 'touch');
  // One polite region (design 12): a refusal must not interrupt a busy desk. The verdict word comes first.
  const polite = useMemo(
    () => (props.announcement ? { ...props.announcement, polite: true } : null),
    [props.announcement],
  );
  const shortcuts = shortcutsFor({
    record: recordOpen,
    rollCall: call !== null,
    views: views.length,
    walkIn: false,
    compact,
  });
  const { person, mark } = useRollMarks(op, floor);
  const list = (
    <ListBody
      op={op}
      floor={floor}
      controls={controls}
      wide={wide}
      tracks={tracks}
      online={state.online}
      timeZone={timeZone}
      camera={camera}
      compact={compact}
    />
  );
  const result = resultOf(state.loop, counts);
  // The open record's template, for the stack's "This pass": a read's outcome, else the live scan's.
  const [opened, setOpened] = useState<CurrentTemplate | null>(null);
  // A record opened from a list has no outcome: the row it came from names the template.
  const ref = op.record;
  const row = ref?.kind === 'pass' ? op.results.find((r) => r.passId === ref.passId) : undefined;
  const listed: CurrentTemplate | null = row ? { name: row.templateName } : null;
  const template: CurrentTemplate | null = recordOpen
    ? (result?.template ?? opened ?? listed)
    : null;
  const ctx = recordContext({
    op,
    props,
    timeZone,
    clock: now,
    machine,
    buddy: result ? scanView.buddy : null,
    result,
    onTemplate: setOpened,
  });
  const record = (
    <RecordSlot
      op={op}
      ctx={ctx}
      scanCard={scanCard}
      dock={props.dock}
      result={result}
      session={session}
      machine={machine}
      person={person}
      mark={mark}
      call={call}
      counts={counts}
      chip={chip}
      timeZone={timeZone}
    />
  );
  return (
    <InputModeContext.Provider value={input.mode}>
      <div
        ref={appRef}
        className="op-app"
        data-input={input.mode}
        data-call={callMgr.visible ? '' : undefined}
        data-testid="operator-workspace"
        data-surface="operator"
        data-tier={tier}
        data-record={front ? 'open' : 'closed'}
        style={scanBrandStyle(props.branding)}
        onPointerDown={(e) => refocus(e.target)}
      >
        <TopBar
          session={session}
          chip={chip}
          counts={counts}
          logoUrl={props.logoUrl}
          modeLabel={props.modeLabel}
          chips={props.chips}
          testing={props.testing}
          menu={props.menu}
          onStaff={props.onTitle}
          undo={undoOf(op)}
          rollCall={
            call ? { done: call.counts.present + call.counts.out, total: call.counts.total } : null
          }
        />
        <div className="op-body" data-floor>
          <section className="op-list-pane" aria-label={OPERATOR_COPY.landmark.lists}>
            <OperatorField
              op={op}
              readiness={readiness}
              reader={reader}
              camera={compact ? camera : null}
              wide={compact ? null : camera}
            />
            {call ? null : (
              <ViewTabs
                views={views}
                view={view}
                counts={{
                  problems: op.problems.open.length,
                  inside: inNowOf(counts)?.count ?? 0,
                }}
                onChange={op.changeView}
                status={searchLine(op)}
                inert={covered}
              />
            )}
            <div
              role="tabpanel"
              id={panelId}
              aria-labelledby={isSearching || call ? undefined : tabId(view)}
              aria-label={
                isSearching ? 'Search results' : call ? OPERATOR_COPY.views.rollTitle : undefined
              }
              className="op-panel"
              inert={covered}
              data-results={isSearching ? RESULT_LIST_ID : undefined}
            >
              {list}
            </div>
            <DeskCoachSlot where="list" recordFront={coachOnRecord} />
          </section>
          <main
            className="op-record-pane"
            data-operator-record
            aria-label={OPERATOR_COPY.landmark.record}
            inert={compact && !front}
          >
            {recordOpen && !scanCard ? (
              <RecordNav onClose={op.close} keys={input.mode === 'keys'} />
            ) : null}
            {record}
            <DeskCoachSlot where="record" recordFront={coachOnRecord} />
          </main>
          <AcceptedDesk session={session} current={template} />
          <Floor
            floor={floor}
            online={state.online}
            counts={counts}
            now={op.clock}
            timeZone={timeZone}
            controls={controls}
          />
        </div>
        <StatusBar
          online={state.online}
          syncedAt={op.activity.syncedAt}
          place=""
          call={callMgr}
          timeZone={timeZone}
          onHelp={() => op.send({ t: 'help', open: true })}
          facts={{
            searching: isSearching,
            record: recordOpen,
            compact,
            front: front ? 'record' : 'list',
            undoable: op.undoable,
            views: views.length,
            rollCall: call !== null,
            checkable: op.previewRow ? canCheckInRow(op.previewRow) : false,
          }}
        />
        <HelpSheet
          open={ui.help}
          onOpenChange={(open) => op.send({ t: 'help', open })}
          rows={shortcuts}
        />
        <LiveAnnouncer message={polite} />
        {op.actions.sheet}
        <Toaster />
        <RollCallDialogs
          roll={floor.roll}
          controls={controls}
          place={floor.inside.state.places.map((p) => p.name).join(', ')}
        />
      </div>
    </InputModeContext.Provider>
  );
}
