import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { useNow } from '../../ui/rel-time.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { useLookup } from '../lookup/use-lookup.ts';
import type { MachineState } from '../machine/internal.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import type { Command, OperatorView } from './keys.ts';
import { useProblemActions } from './lists/let-in.ts';
import { mergeActivity, problemsOf } from './lists/problems-model.ts';
import { useResultHighlight } from './lists/use-result-highlight.ts';
import { useSessionActivity } from './lists/use-session-activity.ts';
import { useLookUp } from './look-up/use-look-up.ts';
import { INITIAL, type RecordRef, reduceOperator, searching } from './operator-model.ts';
import { scanLive } from './operator-open.ts';
import { useCheckInRun } from './use-check-in-run.ts';
import { useOpenRecord } from './use-open-record.ts';
import { useOperatorCommands } from './use-operator-commands.ts';
import { useScanFeed } from './use-scan-feed.ts';
import { useUndoFocus } from './use-undo-focus.ts';
import { restOnLoad, rowKeyOfFocus, settleFocusSoon } from './workspace/focus.ts';
import type { InputModeControl } from './workspace/input-mode.ts';

/**
 * Everything the workspace decides: which list, what is typed, what is open, and what each key
 * does. The machine still owns scans; this holds the operator's choices and wires the keys.
 */
export function useOperator({
  api,
  runtime,
  session,
  views,
  poll,
  input,
  compact = false,
}: {
  api: ScanApi;
  runtime: ScanRuntime;
  session: ScanSession;
  /** The list views this session has, in tab order: ⌥1 is the first. */
  views: readonly OperatorView[];
  /** Activity's read: the hub's pulse count, and whether the hub is up. */
  poll?: { kick: number; hubUp: boolean };
  /** The input mode and the signal a hardware key sends it. */
  input: Pick<InputModeControl, 'mode' | 'hardwareKey'>;
  /** Under 1024 px one pane shows at a time, and `ui.front` says which. */
  compact?: boolean;
}) {
  const touch = input.mode === 'touch';
  const touchRef = useRef(touch);
  touchRef.current = touch;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const { state, dispatch: machine } = useScanMachine();
  const [ui, send] = useReducer(reduceOperator, INITIAL);
  const activity = useSessionActivity(api, state.online, poll);
  const opener = useRef<string | null>(null);
  const [missed, setMissed] = useState(false);
  const clock = useNow(30_000);
  const recordKeys = useRef<((command: Command) => boolean) | null>(null);
  /** A roll call in progress: S, X and Enter are its marks, and it answers first. */
  const rollKeys = useRef<{ open: boolean; run: (command: Command) => boolean } | null>(null);
  const live = scanLive(state.loop);
  const last = state.recent[0];
  // Touch: the keypad shows when asked for, and by default offline or when names cannot be searched.
  const [padChoice, setPad] = useState<boolean | null>(null);
  const allowPeople = session.scanner?.settings.lookup ?? false;
  const lookup = useLookup(api, true, allowPeople, (code) => {
    setQuery('');
    runtime.emit({ method: 'manual', code });
  });
  const { change, submit } = lookup;
  const checkInRun = useCheckInRun(runtime, touchRef, live, last);
  const setQuery = useCallback(
    (q: string) => {
      change(q);
      checkInRun.reset();
      setMissed(false);
      send({ t: 'query', q });
    },
    [change, checkInRun.reset],
  );
  const pad = touch && (padChoice ?? (!state.online || !allowPeople));
  const found = lookup.result;
  const results = found?.items ?? [];
  const actions = useProblemActions(
    api,
    session.staff?.name ?? null,
    () => void activity.refresh(),
  );
  const everything = useMemo(
    () => mergeActivity(activity.problemItems, activity.items),
    [activity.items, activity.problemItems],
  );
  const problems = problemsOf(everything, clock, actions.settled);
  const undoId =
    last?.scanId && last.undoable && (last.outcome.undoUntil ?? 0) > Date.now()
      ? last.scanId
      : null;
  const previewed = results[ui.highlight];
  // A highlighted hit is shown from the search row, not opened: /resolve is a live row on monitors.
  // Touch has no highlight to preview: a tap opens the record. Compact has no pane beside the list.
  const preview: RecordRef | null =
    !touch && !compact && searching(ui) && previewed
      ? { kind: 'pass', passId: previewed.passId, from: 'preview' }
      : null;

  useResultHighlight(found?.items, previewed?.passId, send);

  // `submit` may pick a single hit or a short code on its own. The operator never keeps that state:
  // it opens the hit, or says there was none, and clears it so search keeps working.
  const { picked, back } = lookup;

  useEffect(() => restOnLoad(touchRef.current), []);

  // A check in or an undo is under way: a second chord waits for it.
  const busy = state.loop.s === 'checking' || state.loop.s === 'applying';
  const latest = useRef({ ui, results, undoId, busy });
  latest.current = { ui, results, undoId, busy };

  const { waitingOn, abandon, resolved } = checkInRun;
  const { open: openRaw, close: closeRaw } = useOpenRecord({
    run: checkInRun,
    latest,
    opener,
    touchRef,
    compactRef,
    send,
    machine,
  });
  const look = useLookUp({
    state: state as MachineState,
    send: machine,
    runtime,
    setQuery,
    openRaw,
    closeRaw,
  });
  const { open, close } = look;
  const record = ui.record ?? preview;
  const recordOpen = live || record !== null || look.looking;
  // A search preview is not a record the operator opened: the Desk practice ticks on this one.
  const recordCommitted = live || ui.record !== null || look.looking;
  useEffect(() => {
    if (!picked) return;
    const passId = picked.card?.passId;
    back();
    if (passId) open(passId, 'search');
    else setMissed(true);
  }, [picked, back, open]);
  const keepFocusAfterUndo = useUndoFocus(touchRef);
  const undo = useCallback(
    (scanId: string) => {
      machine({ type: 'undo', scanId });
      checkInRun.reset();
      keepFocusAfterUndo();
    },
    [machine, checkInRun.reset, keepFocusAfterUndo],
  );
  const changeView = useCallback(
    (view: OperatorView) => {
      const onRow = rowKeyOfFocus() !== null;
      change('');
      send({ t: 'view', view });
      if (onRow && !touchRef.current)
        settleFocusSoon(() => document.querySelector<HTMLElement>('.op-panel [data-roving]'));
    },
    [change],
  );

  const frontRef = useRef<'list' | 'record'>('list');
  useOperatorCommands({
    latest,
    touchRef,
    compactRef,
    frontRef,
    recordOpen,
    views,
    send,
    setQuery,
    open,
    close,
    undo,
    changeView,
    submit,
    waitingOn,
    rollKeys,
    recordKeys,
    input,
    modes: look.canLook,
    identify: look.mode === 'identify',
    setMode: look.setMode,
  });

  useScanFeed({
    live: live || look.looking,
    latest,
    send,
    machine,
    last,
    refresh: activity.refresh,
    compactRef,
  });

  return {
    state,
    look,
    runtime,
    machine,
    ui,
    send,
    lookup,
    results,
    activity,
    linked: session.linked ?? [],
    timeZone: session.scanner?.timeZone,
    problems,
    actions,
    open,
    resolved,
    abandon,
    close,
    undo,
    changeView,
    setQuery,
    record,
    previewRow: previewed ?? null,
    missed,
    recordOpen,
    recordCommitted,
    live,
    allowPeople,
    touch,
    pad,
    setPad,
    recordKeys,
    rollKeys,
    frontRef,
    undoable: undoId !== null,
    clock,
  };
}
