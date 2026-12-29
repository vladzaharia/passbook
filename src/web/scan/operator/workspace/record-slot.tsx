import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import type { MachineEvent } from '../../machine/access-events.ts';
import type { Loop, ScanOutcome } from '../../machine/types.ts';
import { deskOf } from '../../result/desk.ts';
import { TicketChoice } from '../../result/ticket-choice.tsx';
import { sessionTime } from '../../ui/session-time.ts';
import { nextToConfirm, rollOrder } from '../floor/floor-model.ts';
import { RollCallStrip } from '../floor/roll-call-cards.tsx';
import type { useFloor } from '../floor/use-floor.ts';
import type { useRollMarks } from '../floor/use-roll-marks.ts';
import { LookPane } from '../look-up/look-pane.tsx';
import { type RecordContext, RecordPass, RecordScan } from '../record/record.tsx';
import { RecordPreview } from '../record/record-preview.tsx';
import type { useOperator } from '../use-operator.ts';
import { Kbd } from './command-field.tsx';
import { useLearnedKeys } from './idle-keys.tsx';
import { IdleView } from './idle-view.tsx';
import { inNowOf, type SessionChip } from './session-state.ts';

/** The pass a machine answer is of: the card it held, the read's own pass, else the card the answer carries. */
export function passIdOf(loop: Loop, outcome: ScanOutcome): string | null {
  const held = 'card' in loop ? loop.card : null;
  return (
    held?.passId ??
    ('input' in loop ? loop.input.passId : undefined) ??
    outcome.card?.passId ??
    null
  );
}

/** Back (compact, where the list is behind the record) and Close (split and wide): one Esc. */
export function RecordNav({ onClose, keys }: { onClose: () => void; keys: boolean }) {
  return (
    <>
      <button type="button" className="op-back" onClick={onClose} aria-keyshortcuts="Escape">
        <ArrowLeft aria-hidden /> {OPERATOR_COPY.nav.back}
        {keys ? <Kbd>Esc</Kbd> : null}
      </button>
      <button type="button" className="op-close" onClick={onClose} aria-keyshortcuts="Escape">
        {OPERATOR_COPY.record.close} <Kbd>Esc</Kbd>
      </button>
    </>
  );
}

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
}) {
  const { state } = op;
  const learned = useLearnedKeys(session.staff?.id, !op.touch);
  if (scanCard) {
    return (
      <div className="op-scan-card">
        {scanCard}
        {dock}
      </div>
    );
  }
  if (op.live && result?.tickets)
    return <TicketChoice tickets={result.tickets} dispatch={machine} online={state.online} />;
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
        {OPERATOR_COPY.record.checking}
      </p>
    );
  }
  if (op.look.view) {
    return (
      <LookPane
        view={op.look.view}
        suggestions={session.noteSuggestions ?? []}
        online={state.online}
        api={ctx.api}
        runtime={ctx.runtime}
        timeZone={timeZone}
        keys={!op.touch}
        recordKeys={op.recordKeys}
        onCheckIn={op.look.checkIn}
      />
    );
  }
  if (op.record?.kind === 'pass' && op.record.from === 'preview') {
    const row = op.previewRow;
    return row ? (
      <RecordPreview
        row={row}
        timeZone={timeZone}
        onOpen={() => op.open(row.passId, 'search')}
        onCheckIn={
          op.look.mode === 'identify'
            ? undefined
            : () => op.open(row.passId, 'search', { run: 'primary-if-check-in' })
        }
      />
    ) : null;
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
        looked: op.look.log.length,
      }}
      learned={learned}
      onOpen={(item) => item.passId && op.open(item.passId, 'activity')}
      onUndo={op.undo}
      onProblems={() => op.changeView('problems')}
      onHelp={() => op.send({ t: 'help', open: true })}
    />
  );
}
