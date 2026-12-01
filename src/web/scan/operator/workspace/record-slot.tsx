import type { ReactNode } from 'react';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { MachineEvent } from '../../machine/access-events.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { deskOf } from '../../result/desk.ts';
import { sessionTime } from '../../ui/session-time.ts';
import { nextToConfirm, rollOrder } from '../floor/floor-model.ts';
import { RollCallStrip } from '../floor/roll-call-cards.tsx';
import type { useFloor } from '../floor/use-floor.ts';
import type { useRollMarks } from '../floor/use-roll-marks.ts';
import type { ShortcutRow } from '../keys.ts';
import { passIdOf, type RecordContext, RecordPass, RecordScan } from '../record/record.tsx';
import { RecordPreview } from '../record/record-preview.tsx';
import type { useOperator } from '../use-operator.ts';
import { IdleView } from './idle-view.tsx';
import { inNowOf, type SessionChip } from './session-state.ts';

type Marks = ReturnType<typeof useRollMarks>;

/** What the record pane shows: a card, a live result, a preview, a record with its roll-call strip, or the idle view. */
export function RecordSlot({
  op,
  ctx,
  scanCard,
  dock,
  result,
  session,
  machine,
  person,
  mark,
  call,
  counts,
  chip,
  timeZone,
  shortcuts,
}: {
  op: ReturnType<typeof useOperator>;
  ctx: RecordContext;
  scanCard: ReactNode;
  dock: ReactNode;
  result: ScanOutcome | null;
  session: ScanSession;
  machine: (event: MachineEvent) => void;
  person: Marks['person'];
  mark: Marks['mark'];
  call: ReturnType<typeof useFloor>['roll']['call'];
  counts: ScanCounts;
  chip: SessionChip;
  timeZone: string | undefined;
  shortcuts: readonly ShortcutRow[];
}) {
  const { state } = op;
  if (scanCard) {
    return (
      <div className="op-scan-card">
        {scanCard}
        {dock}
      </div>
    );
  }
  if (op.live) {
    return result ? (
      <RecordScan
        ctx={ctx}
        outcome={result}
        passId={passIdOf(state.loop, result)}
        desk={deskOf(state.loop, session, machine)}
      />
    ) : (
      <p className="op-checking" role="status">
        Checking
      </p>
    );
  }
  if (op.record?.kind === 'pass' && op.record.from === 'preview') {
    return op.previewRow ? <RecordPreview row={op.previewRow} timeZone={timeZone} /> : null;
  }
  if (op.record?.kind === 'pass') {
    return (
      <>
        {person ? (
          <RollCallStrip
            person={person}
            place={person.placeName}
            seen={sessionTime(person.since, timeZone)}
            onMark={(status) => mark(person.passId, status)}
            onNext={() => {
              const next = call ? nextToConfirm(rollOrder(call), person.passId) : null;
              if (next) op.open(next, 'roll-call');
            }}
          />
        ) : null}
        <RecordPass key={op.record.passId} ctx={ctx} record={op.record} />
      </>
    );
  }
  return (
    <IdleView
      facts={{
        items: op.activity.items,
        today: counts.today,
        inNow: inNowOf(counts),
        needYou: op.problems.open.length,
        chip,
        now: op.clock,
        timeZone,
      }}
      keys={shortcuts.filter((row) => ['search', 'undo', 'views', 'help'].includes(row.id))}
      onOpen={(item) => item.passId && op.open(item.passId, 'activity')}
      onUndo={op.undo}
      onProblems={() => op.changeView('problems')}
      onHelp={() => op.send({ t: 'help', open: true })}
    />
  );
}
