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
  undoable: boolean;
  views: number;
  rollCall?: boolean;
  /** The highlighted row can be checked in with ⌘↵. */
  checkable?: boolean;
  /** The record's primary button, as it reads. */
  primaryLabel?: string;
}

/** The keys that do something where focus is right now, for the status bar. */
export function hintsOf(f: HintFacts): KeyHint[] {
  const hints: KeyHint[] = [];
  if (f.zone === 'text')
    return [
      { keys: '⌘↵', label: H.save },
      { keys: 'Esc', label: H.cancel },
    ];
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
        { keys: 'N', label: H.note },
        { keys: 'O', label: H.out },
        { keys: 'Esc', label: H.close },
      );
  }
  if (f.undoable) hints.push({ keys: '⌘Z', label: H.undo });
  if (f.views > 1) hints.push({ keys: viewKeys(f.views), label: H.lists });
  return hints;
}
