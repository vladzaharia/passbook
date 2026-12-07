import { type Dispatch, type MutableRefObject, useCallback } from 'react';
import type { ScanMode } from '../machine/identify-state.ts';
import type { Command, OperatorView } from './keys.ts';
import { actOnRowCommand, focusedRowList } from './lists/row-keys.ts';
import type { SearchResult } from './lists/search-results.tsx';
import {
  canCheckInRow,
  type OperatorEvent,
  type OperatorState,
  type RecordRef,
  searching,
} from './operator-model.ts';
import { codeLike, type From, type OpenOptions } from './operator-open.ts';
import { type Held, type KeyFacts, useOperatorKeys } from './use-operator-keys.ts';
import {
  flashKey,
  focusHeading,
  focusSearch,
  leaveField,
  searchField,
  settleFocusSoon,
} from './workspace/focus.ts';
import type { InputModeControl } from './workspace/input-mode.ts';

const openPassId = (r: RecordRef | null) => (r?.kind === 'pass' ? r.passId : null);

type Latest = {
  ui: OperatorState;
  results: SearchResult['items'];
  undoId: string | null;
  busy: boolean;
};

/** What each command does, and the facts a key's meaning depends on, wired to the one key listener. */
export function useOperatorCommands(o: {
  latest: MutableRefObject<Latest>;
  touchRef: { current: boolean };
  compactRef: { current: boolean };
  /** The pane the workspace shows in front, camera and boot card included. */
  frontRef: { current: 'list' | 'record' };
  recordOpen: boolean;
  /** Look up is the mode: nothing here acts on a person's list row. */
  identify: boolean;
  views: readonly OperatorView[];
  send: Dispatch<OperatorEvent>;
  setQuery: (q: string) => void;
  open: (passId: string, from: From, opts?: OpenOptions) => void;
  close: () => void;
  undo: (scanId: string) => void;
  changeView: (view: OperatorView) => void;
  submit: () => void;
  waitingOn: (passId: string | null) => boolean;
  rollKeys: MutableRefObject<{ open: boolean; run: (command: Command) => boolean } | null>;
  recordKeys: MutableRefObject<((command: Command) => boolean) | null>;
  input: Pick<InputModeControl, 'mode' | 'hardwareKey'>;
  /** The session may look people up: C and I switch the mode. */
  modes: boolean;
  setMode: (mode: ScanMode) => void;
}): void {
  const { latest, touchRef, compactRef, send, setQuery, open, close, undo, changeView } = o;
  const { submit, waitingOn, rollKeys, recordKeys, setMode } = o;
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
          if (!focusHeading() && compactRef.current) leaveField();
          break;
        case 'focus-record':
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
        case 'mode':
          setMode(command.mode);
          break;
        case 'type':
          focusSearch(false);
          setQuery(u.query + command.ch);
          break;
        default:
          // Look up reads: O, S and X on a list row would act on people.
          if (o.identify) {
            if (recordKeys.current?.(command) && !touchRef.current) settleFocusSoon(() => null);
            break;
          }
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
    [
      latest,
      touchRef,
      compactRef,
      rollKeys,
      recordKeys,
      send,
      close,
      open,
      undo,
      changeView,
      submit,
      setQuery,
      waitingOn,
      setMode,
      o.identify,
    ],
  );
  const facts = (): KeyFacts => ({
    views: o.views,
    fieldText: latest.current.ui.query.length > 0,
    record: o.recordOpen,
    compact: compactRef.current,
    front: o.frontRef.current,
    rollCall: rollKeys.current?.open ?? false,
    walkIn: false,
    modes: o.modes,
    rowList: o.identify ? null : focusedRowList(),
    undoable: latest.current.undoId !== null,
    recordId: openPassId(latest.current.ui.record),
  });
  useOperatorKeys(facts, run, { onHardware: o.input.hardwareKey, mode: o.input.mode });
}
