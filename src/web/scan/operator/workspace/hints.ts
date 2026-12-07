import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { viewKeys, type Zone } from '../keys.ts';

const H = OPERATOR_COPY.hints;

export interface KeyHint {
  keys: string;
  label: string;
}

export interface HintFacts {
  zone: Zone;
  /** The field holds text: the results are showing. */
  searching: boolean;
  record: boolean;
  /** Look up is showing: nothing there marks a person out, and N needs a person found. */
  lookUp?: boolean;
  noteable?: boolean;
  undoable: boolean;
  views: number;
  rollCall?: boolean;
  /** The highlighted row can be checked in with ⌘↵. */
  checkable?: boolean;
  /** The record's primary button, as it reads. */
  primaryLabel?: string;
  /** One pane at a time (under 1024 px): the keys that work are the ones for the pane in front. */
  compact?: boolean;
  front?: 'list' | 'record';
}

/** The compact tier's sets: at most three, then Shortcuts, and Esc says Back where it closes the record. */
function compactHints(f: HintFacts): KeyHint[] {
  const lists = f.views > 1 ? { keys: viewKeys(f.views), label: H.lists } : null;
  const undo = f.undoable ? { keys: '⌘Z', label: H.undo } : null;
  const shown = f.record && f.front === 'record';
  let set: (KeyHint | null)[];
  if (f.zone === 'search' && f.searching)
    set = shown
      ? [{ keys: '↑↓', label: H.results }, { keys: 'Esc', label: H.clear }, undo]
      : [
          { keys: '↑↓', label: H.move },
          { keys: '↵', label: H.open },
          f.checkable ? { keys: '⌘↵', label: H.checkIn } : { keys: 'Esc', label: H.clear },
        ];
  else if (f.zone === 'search')
    set = shown ? [{ keys: 'Esc', label: H.person }, lists, undo] : [lists, undo];
  else if (shown && f.rollCall)
    set = [
      { keys: 'S', label: H.safe },
      { keys: 'X', label: H.gone },
      { keys: '↵', label: H.next },
    ];
  else if (shown)
    set = [{ keys: '↵', label: f.primaryLabel || H.open }, { keys: 'Esc', label: H.back }, undo];
  else if (f.rollCall)
    set = [
      { keys: 'S', label: H.safe },
      { keys: 'X', label: H.gone },
      { keys: '↵', label: H.open },
    ];
  else set = [{ keys: '↵', label: H.open }, lists, { keys: '/', label: H.search }];
  return set.filter((h): h is KeyHint => h !== null).slice(0, 3);
}

/** The keys that do something where focus is right now, for the status bar. */
export function hintsOf(f: HintFacts): KeyHint[] {
  const hints: KeyHint[] = [];
  if (f.zone === 'text')
    return [
      { keys: '⌘↵', label: H.save },
      { keys: 'Esc', label: H.cancel },
    ];
  if (f.compact) return compactHints(f);
  if (f.zone === 'search') {
    if (f.searching) {
      hints.push({ keys: '↑↓', label: H.move }, { keys: '↵', label: H.open });
      if (f.checkable) hints.push({ keys: '⌘↵', label: H.checkIn });
      hints.push({ keys: 'Esc', label: H.clear });
    } else hints.push({ keys: '↵', label: H.lookUp }, { keys: 'Esc', label: H.close });
  } else {
    hints.push({ keys: '/', label: H.search });
    if (f.record && f.rollCall)
      hints.push(
        { keys: 'S', label: H.safe },
        { keys: 'X', label: H.gone },
        { keys: 'Esc', label: H.close },
      );
    else if (f.record)
      hints.push(
        { keys: '↵', label: f.primaryLabel || H.open },
        ...(f.lookUp && !f.noteable ? [] : [{ keys: 'N', label: H.note }]),
        ...(f.lookUp ? [] : [{ keys: 'O', label: H.out }]),
        { keys: 'Esc', label: H.close },
      );
  }
  if (f.undoable) hints.push({ keys: '⌘Z', label: H.undo });
  if (f.views > 1) hints.push({ keys: viewKeys(f.views), label: H.lists });
  return hints;
}
