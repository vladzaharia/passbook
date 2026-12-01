import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { useNow } from '../../ui/rel-time.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { useLookup } from '../lookup/use-lookup.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import type { Command, OperatorView } from './keys.ts';
import { useProblemActions } from './lists/let-in.ts';
import { problemsOf } from './lists/problems-model.ts';
import { actOnRowCommand, focusedRowList } from './lists/row-keys.ts';
import { useSessionActivity } from './lists/use-session-activity.ts';
import {
  canCheckInRow,
  INITIAL,
  type RecordRef,
  reduceOperator,
  searching,
} from './operator-model.ts';
import { codeLike, scanLive } from './operator-open.ts';
import { useCheckInRun } from './use-check-in-run.ts';
import { useOpenRecord } from './use-open-record.ts';
import { type Held, type KeyFacts, useOperatorKeys } from './use-operator-keys.ts';
import { useScanFeed } from './use-scan-feed.ts';
import { useUndoFocus } from './use-undo-focus.ts';
import {
  flashKey,
  focusHeading,
  focusSearch,
  restOnLoad,
  rowKeyOfFocus,
  searchField,
  settleFocusSoon,
} from './workspace/focus.ts';
import type { InputModeControl } from './workspace/input-mode.ts';

const openPassId = (r: RecordRef | null) => (r?.kind === 'pass' ? r.passId : null);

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
}) {
  const touch = input.mode === 'touch';
  const touchRef = useRef(touch);
  touchRef.current = touch;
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
  // The problems page and the newest scans overlap; a problem settled by a later check-in needs both.
  const everything = useMemo(() => {
    const byId = new Map(
      [...activity.problemItems, ...activity.items].map((item) => [item.id, item]),
    );
    return [...byId.values()].sort((a, b) => b.at - a.at);
  }, [activity.items, activity.problemItems]);
  const problems = problemsOf(everything, clock, actions.settled);
  const undoId =
    last?.scanId && last.undoable && (last.outcome.undoUntil ?? 0) > Date.now()
      ? last.scanId
      : null;
  const previewed = results[ui.highlight];
  // A highlighted hit is shown from the search row, not opened: /resolve is a live row on monitors.
  const preview: RecordRef | null =
    searching(ui) && previewed ? { kind: 'pass', passId: previewed.passId, from: 'preview' } : null;
  const record = ui.record ?? preview;
  const recordOpen = live || record !== null;

  // Fresh results highlight the first row, or the one that was highlighted when it is still there
  // (a scan restoring the field re-runs the search), so the record previews it and Enter opens it.
  const highlighted = useRef<string | null>(null);
  highlighted.current = previewed?.passId ?? highlighted.current;
  useEffect(() => {
    const items = found?.items ?? [];
    const keep = items.findIndex((row) => row.passId === highlighted.current);
    send({ t: 'highlight', index: items.length ? Math.max(0, keep) : -1 });
  }, [found]);

  // `submit` may pick a single hit or a short code on its own. The operator never keeps that state:
  // it opens the hit, or says there was none, and clears it so search keeps working.
  const { picked, back } = lookup;

  useEffect(() => restOnLoad(touchRef.current), []);

  // A check in or an undo is under way: a second chord waits for it.
  const busy = state.loop.s === 'checking' || state.loop.s === 'applying';
  const latest = useRef({ ui, results, undoId, busy });
  latest.current = { ui, results, undoId, busy };

  const { waitingOn, abandon, resolved } = checkInRun;
  const { open, close } = useOpenRecord({
    run: checkInRun,
    latest,
    opener,
    touchRef,
    send,
    machine,
  });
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

  const run = useCallback(
    (command: Command, held?: Held) => {
      const { ui: u, results: found, undoId: target } = latest.current;
      flashKey(command.c);
      switch (command.c) {
        case 'focus-search':
          focusSearch(true);
          break;
        case 'clear':
          setQuery('');
          break;
        case 'blur-field':
          focusHeading();
          break;
        case 'close-record':
          close();
          break;
        case 'move':
          send({ t: 'move', by: command.by, count: found.length });
          break;
        case 'open': {
          const row = found[u.highlight];
          if (touchRef.current) {
            const q = u.query.trim();
            const only = found.length === 1 ? found[0] : undefined;
            if (codeLike(q) || found.length === 0) submit();
            else if (only) open(only.passId, 'search');
            else searchField()?.blur();
          } else if (searching(u) && row) open(row.passId, 'search');
          else submit();
          break;
        }
        case 'check-in-row': {
          const row = found[u.highlight];
          if (!row) break;
          if (searching(u) && canCheckInRow(row))
            open(row.passId, 'search', { run: 'primary-if-check-in' });
          else open(row.passId, 'search');
          break;
        }
        case 'save-text':
          document.activeElement?.closest('form')?.requestSubmit();
          break;
        case 'undo':
          if (target) undo(target);
          break;
        case 'view':
          changeView(command.view);
          break;
        case 'help':
          send({ t: 'help', open: true });
          break;
        case 'type':
          focusSearch(false);
          setQuery(u.query + command.ch);
          break;
        default:
          if (held?.row && actOnRowCommand(command.c, held.row)) break;
          if (!held && actOnRowCommand(command.c)) break;
          if (held?.row && (command.c === 'out' || command.c === 'safe' || command.c === 'gone'))
            break;
          // The record it was pressed in is gone or changed: a late O marks no one else out.
          if (held && command.c === 'out' && held.recordId !== openPassId(u.record)) break;
          // The one tap is still working: a second primary would check the person in again.
          if (command.c === 'primary' && (waitingOn(openPassId(u.record)) || latest.current.busy))
            break;
          if (rollKeys.current?.run(command)) break;
          if (recordKeys.current?.(command) && !touchRef.current) settleFocusSoon(() => null);
      }
    },
    [close, open, undo, changeView, submit, setQuery, waitingOn],
  );
  const facts = (): KeyFacts => ({
    views,
    fieldText: latest.current.ui.query.length > 0,
    record: recordOpen,
    rollCall: rollKeys.current?.open ?? false,
    walkIn: false,
    rowList: focusedRowList(),
    undoable: latest.current.undoId !== null,
    recordId: openPassId(latest.current.ui.record),
  });
  useOperatorKeys(facts, run, { onHardware: input.hardwareKey, mode: input.mode });

  useScanFeed({ live, latest, send, machine, last, refresh: activity.refresh });

  return {
    state,
    runtime,
    machine,
    ui,
    send,
    lookup,
    results,
    activity,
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
    live,
    allowPeople,
    touch,
    pad,
    setPad,
    recordKeys,
    rollKeys,
    undoable: undoId !== null,
    clock,
  };
}
