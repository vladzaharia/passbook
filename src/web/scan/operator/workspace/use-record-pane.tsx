import { type ReactNode, useState } from 'react';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { CurrentTemplate } from '../../accepted/model.ts';
import { useScanMachine } from '../../machine/use-scan-machine.ts';
import { resultOf } from '../../result/desk.ts';
import type { useFloor } from '../floor/use-floor.ts';
import type { useRollMarks } from '../floor/use-roll-marks.ts';
import type { useOperator } from '../use-operator.ts';
import { recordContext } from './record-context.ts';
import { RecordSlot } from './record-slot.tsx';
import type { SessionChip } from './session-state.ts';
import type { WorkspaceProps } from './workspace.tsx';

/** The record pane's content and the open record's template, for the accepted-passes stack. */
export function useRecordPane({
  op,
  props,
  counts,
  chip,
  timeZone,
  recordOpen,
  scanCard,
  rolls,
  call,
}: {
  op: ReturnType<typeof useOperator>;
  props: WorkspaceProps;
  counts: ScanCounts;
  chip: SessionChip;
  timeZone: string | undefined;
  recordOpen: boolean;
  scanCard: ReactNode;
  rolls: ReturnType<typeof useRollMarks>;
  call: ReturnType<typeof useFloor>['roll']['call'];
}) {
  const { dispatch: machine, now, view: scanView } = useScanMachine();
  const result = resultOf(op.state.loop, counts);
  // A read's outcome, else the live scan's, else the row a list opened it from.
  const [opened, setOpened] = useState<CurrentTemplate | null>(null);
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
      session={props.session}
      machine={machine}
      person={rolls.person}
      mark={rolls.mark}
      call={call}
      counts={counts}
      chip={chip}
      timeZone={timeZone}
    />
  );
  return { record, template };
}
