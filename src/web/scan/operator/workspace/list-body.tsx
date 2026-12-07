import { Siren } from 'lucide-react';
import { Button } from '../../../ui/button.tsx';
import { ACCESS_COPY } from '../../ui/copy-access.ts';
import type { RollControls } from '../floor/roll-call-dialogs.tsx';
import type { Floor } from '../floor/use-floor.ts';
import { ActivityView } from '../lists/activity-view.tsx';
import { InsideView } from '../lists/inside-view.tsx';
import { ProblemsView } from '../lists/problems-view.tsx';
import { RollCallView } from '../lists/roll-call-view.tsx';
import { resultsLine, SearchResults } from '../lists/search-results.tsx';
import { searching } from '../operator-model.ts';
import type { useOperator } from '../use-operator.ts';
import { type CameraControl, CameraDock } from './camera-dock.tsx';
import { searchField } from './focus.ts';
import { TouchPad } from './touch-pad.tsx';

type Op = ReturnType<typeof useOperator>;

const hintOf = (op: Op) =>
  searching(op.ui) && op.lookup.result === null
    ? op.lookup.busy
      ? 'Searching'
      : 'Type 3 letters'
    : null;

/** What the search says about itself: the count, or why there is none yet. */
export const searchLine = (op: Op): string | null =>
  !searching(op.ui)
    ? null
    : op.lookup.result
      ? resultsLine(op.lookup.result.items.length)
      : hintOf(op);

/** The one list the pane shows: search results, a roll call, or the view picked in the tabs. */
function Body({
  op,
  floor,
  controls,
  wide,
  tracks,
  online,
  timeZone,
}: {
  op: Op;
  floor: Floor;
  controls: RollControls;
  wide: boolean;
  tracks: boolean;
  online: boolean;
  timeZone: string | undefined;
  camera: CameraControl;
  compact: boolean;
}) {
  const { ui } = op;
  const view = ui.view;
  const call = floor.roll.call;
  const isSearching = searching(ui);
  const hint = hintOf(op);
  const selectedPassId = op.record?.kind === 'pass' ? op.record.passId : null;
  return op.pad ? (
    <TouchPad op={op} />
  ) : isSearching ? (
    <SearchResults
      result={op.lookup.result}
      busy={op.lookup.busy}
      missed={op.missed}
      highlight={ui.highlight}
      hint={hint}
      error={op.lookup.error}
      wait={op.lookup.seconds}
      timeZone={timeZone}
      onOpen={(passId, key) => {
        if (op.touch) searchField()?.blur();
        op.open(passId, 'search', { opener: key });
      }}
      query={ui.query}
      onCheckIn={
        op.look.mode === 'identify'
          ? undefined
          : (passId, key) => {
              if (op.touch) searchField()?.blur();
              op.open(passId, 'search', { run: 'primary-if-check-in', opener: key });
            }
      }
    />
  ) : call ? (
    <RollCallView
      roll={floor.roll}
      call={call}
      online={online}
      now={op.clock}
      selectedPassId={selectedPassId}
      timeZone={timeZone}
      onOpen={(p, key) => op.open(p.passId, 'roll-call', { opener: key })}
      onPrint={wide ? undefined : () => controls.setPrinting(true)}
      onEnd={wide ? undefined : () => controls.setConfirm('end')}
    />
  ) : view === 'inside' && tracks ? (
    <InsideView
      inside={floor.inside}
      online={online}
      now={op.clock}
      selectedPassId={selectedPassId}
      timeZone={timeZone}
      onOpen={(row, key) => op.open(row.passId, 'inside', { opener: key })}
      counts={!wide}
      footer={
        <footer className="op-rc-foot">
          <Button
            variant="danger"
            iconStart={<Siren aria-hidden />}
            disabled={!online || floor.roll.busy}
            onClick={() => controls.setConfirm('start')}
          >
            {ACCESS_COPY.roll.start}
          </Button>
        </footer>
      }
    />
  ) : view === 'problems' ? (
    <ProblemsView
      open={op.problems.open}
      resolved={op.problems.resolved}
      selectedPassId={selectedPassId}
      timeZone={timeZone}
      onOpen={(item, key) => item.passId && op.open(item.passId, 'problems', { opener: key })}
      onLetIn={op.actions.letIn}
      onSeen={op.actions.seen}
    />
  ) : (
    <ActivityView
      items={op.activity.items}
      loaded={op.activity.loaded}
      unavailable={op.activity.unavailable}
      selectedPassId={selectedPassId}
      timeZone={timeZone}
      onOpen={(item, key) => item.passId && op.open(item.passId, 'activity', { opener: key })}
      onUndo={op.undo}
      looks={op.look.log}
      selectedLookId={op.look.view?.s === 'record' ? op.look.view.result.id : null}
      onLook={(passId) => op.open(passId, 'activity')}
    />
  );
}

/** The list body, and in touch the dock under it. */
export function ListBody(props: Parameters<typeof Body>[0]) {
  const { op, camera, compact } = props;
  // Wide, the camera is a card over the field (input-cards.tsx); compact opens it over the record.
  if (!op.touch || !compact) return <Body {...props} />;
  return (
    <>
      <Body {...props} />
      <CameraDock op={op} camera={camera} />
    </>
  );
}
