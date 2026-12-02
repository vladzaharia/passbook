/**
 * What the operator has open: one list view, the search text, the highlighted row and the person.
 * Pure, so the rules (search replaces the view, a scan never takes focus, Esc order) are tested
 * without a screen. The scan machine keeps owning scans; this holds only the operator's choices.
 */
import type { ScanOutcome } from '../machine/types.ts';
import type { OperatorView } from './keys.ts';

/** A person's record, whichever list or key opened it. */
export type RecordRef =
  | {
      kind: 'pass';
      passId: string;
      from: 'activity' | 'problems' | 'inside' | 'roll-call' | 'search' | 'preview' | 'open';
    }
  | { kind: 'scan'; scanId: string };

export interface OperatorState {
  view: OperatorView;
  query: string;
  /** Index into the search results; -1 when none is highlighted. */
  highlight: number;
  record: RecordRef | null;
  help: boolean;
  /** Which pane is in front. Only the compact tier reads it; from 1024 px both panes are live. */
  front: 'list' | 'record';
  /** A live scan's result is the person on show: the record is the scan, not an opened pass. */
  landed: boolean;
}

export const INITIAL: OperatorState = {
  view: 'activity',
  query: '',
  highlight: -1,
  record: null,
  help: false,
  front: 'list',
  landed: false,
};

export type OperatorEvent =
  | { t: 'view'; view: OperatorView }
  | { t: 'query'; q: string }
  | { t: 'highlight'; index: number }
  | { t: 'move'; by: 1 | -1; count: number }
  | { t: 'open'; ref: RecordRef }
  /** A live scan's result: the person comes to the front, and the query and highlight stay. */
  | { t: 'landed' }
  /** A live scan's result is gone without a close (undo, the next idle): the list comes back. */
  | { t: 'ended' }
  /** Keys keep the highlight, so the list holds its place; touch has no highlight to keep. */
  | { t: 'close'; resetHighlight?: boolean }
  | { t: 'clear' }
  | { t: 'help'; open: boolean };

/**
 * Moving to another hit leaves a record opened from search: the new hit is previewed instead.
 * With no highlight yet, the first one is automatic and a record already opened stays: a fast tap
 * lands before the effect that highlights the first result.
 */
function withHighlight(s: OperatorState, index: number): OperatorState {
  const fromSearch = s.record?.kind === 'pass' && s.record.from === 'search';
  if (!fromSearch || index === s.highlight || s.highlight === -1) return { ...s, highlight: index };
  return { ...s, highlight: index, record: null, front: 'list' };
}

/** A person is open, or a scan's result is on show. */
const personOpen = (s: OperatorState): boolean => s.record !== null || s.landed;

/** Nothing typed: the person comes back to the front if one is open, else the list stays. */
const frontWhenClear = (s: OperatorState): 'list' | 'record' => (personOpen(s) ? 'record' : 'list');

export function reduceOperator(s: OperatorState, e: OperatorEvent): OperatorState {
  switch (e.t) {
    case 'view':
      return { ...s, view: e.view, query: '', highlight: -1, front: 'list' };
    case 'query':
      return e.q.trim()
        ? { ...s, query: e.q, front: 'list' }
        : { ...s, query: e.q, highlight: -1, front: frontWhenClear(s) };
    case 'highlight':
      return withHighlight(s, e.index);
    case 'move': {
      if (e.count <= 0) return withHighlight(s, -1);
      const next = s.highlight + e.by;
      const moved = withHighlight(s, Math.min(e.count - 1, Math.max(0, next)));
      // Moving through results brings them forward; with nothing typed there are none to show.
      return searching(s) ? { ...moved, front: 'list' } : moved;
    }
    case 'open':
      return { ...s, record: e.ref, landed: false, front: 'record' };
    case 'landed':
      return { ...s, record: null, landed: true, front: 'record' };
    case 'ended':
      return s.landed ? { ...s, landed: false, front: 'list' } : s;
    case 'close':
      return {
        ...s,
        record: null,
        landed: false,
        front: 'list',
        highlight: e.resetHighlight ? -1 : s.highlight,
      };
    case 'clear':
      return { ...s, query: '', highlight: -1, front: frontWhenClear(s) };
    case 'help':
      return { ...s, help: e.open };
  }
}

/** Search replaces the list while the field has text. */
export const searching = (s: OperatorState): boolean => s.query.trim().length > 0;

/** Nothing open and nothing typed: the idle view and its focus rule. */
export const idle = (s: OperatorState, scanActive: boolean): boolean =>
  !scanActive && s.record === null && !searching(s);

/**
 * Where focus goes when a scan lands. Only from idle does it move, to the record heading;
 * anywhere else the operator keeps their place (rule 3).
 */
export function landingFocus(s: OperatorState, scanWasActive: boolean): 'heading' | 'stay' {
  return idle(s, scanWasActive) ? 'heading' : 'stay';
}

/**
 * The action a one-tap Check in runs: the open check in of a single, active pass that is not
 * already in. A family or bundle of more than one person, a locked or missing check in, or an
 * answer that is not a card returns null, and the record opens instead.
 */
export function checkInActionOf(outcome: ScanOutcome): string | null {
  const card = outcome.card;
  if (outcome.kind !== 'ready' || !card || card.status !== 'active') return null;
  if (card.door?.state === 'in') return null;
  if (card.bundle && card.bundle.size > 1) return null;
  const act = card.actions.find((a) => a.kind === 'check_in' && a.available && !a.lock);
  return act?.id ?? null;
}

/** A search row the one-tap check in can act on: an active pass that is not already in. */
export const canCheckInRow = (row: { status: string; doorState?: string | null }): boolean =>
  row.status === 'active' && row.doorState !== 'in';
