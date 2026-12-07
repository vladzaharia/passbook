import { b64, unb64 } from '../file-upload/cursor.ts';

/** `rows` emits the sheet page by page, `gone` the linked refs it no longer lists, `done` nothing. */
export type Phase = 'rows' | 'gone' | 'done';

export interface Cursor {
  phase: Phase;
  /** Rows phase: the next page of the sheet. */
  n: number;
  /** Gone phase: the last ref emitted; the next page starts after it. Empty at the start. */
  after: string;
  /**
   * Overlap of the sheet's ids with the linked refs, decided on a page of its own before any pass can be
   * created: `go` removals may run, `skip` the sheet shares no id with them (kept across sheet versions until
   * a connection edit resets the cursor), `empty` the sheet has no rows (this version only), `unknown` not decided.
   */
  check: Check;
}

export type Check = 'unknown' | 'go' | 'skip' | 'empty';

const START: Cursor = { phase: 'rows', n: 0, after: '', check: 'unknown' };
const SUFFIX: Record<Check, string> = { unknown: '', go: ':g', skip: ':s', empty: ':e' };

/** `c1:rows:<n>:<hash>`, `c1:gone:<b64 after>:<hash>`, `c1:done::<hash>`, each with a `:g`, `:s` or `:e` check. */
export function encode(c: Cursor, hash: string): string {
  const end = `${hash}${SUFFIX[c.check]}`;
  if (c.phase === 'rows') return `c1:rows:${c.n}:${end}`;
  if (c.phase === 'gone') return `c1:gone:${c.after ? b64(c.after) : ''}:${end}`;
  return `c1:done::${end}`;
}

/**
 * Where a run over the sheet with this hash continues. A cursor of another sheet version or a broken one
 * starts at the first row; the legacy `<n>:<hash>` is the rows phase.
 */
export function decode(cursor: string | null, hash: string): Cursor {
  const parts = (cursor ?? '').split(':');
  if (parts.length === 2) {
    const [offset, at] = parts;
    const n = Number(offset);
    return at === hash && offset !== '' && Number.isSafeInteger(n) && n >= 0
      ? { phase: 'rows', n, after: '', check: 'unknown' }
      : START;
  }
  const [tag, phase, at, seen, mark, extra] = parts;
  if (tag !== 'c1' || extra !== undefined || at === undefined) return START;
  if (mark !== undefined && mark !== 'g' && mark !== 's' && mark !== 'e') return START;
  // A no-match verdict outlives the sheet version: the passes it created must not count as overlap next time.
  if (mark === 's' && seen !== hash) return { ...START, check: 'skip' };
  if (seen !== hash) return START;
  const check: Check =
    mark === 'g' ? 'go' : mark === 's' ? 'skip' : mark === 'e' ? 'empty' : 'unknown';
  if (phase === 'done') return at === '' ? { phase: 'done', n: 0, after: '', check } : START;
  if (phase === 'gone') {
    if (at === '') return { phase: 'gone', n: 0, after: '', check };
    const after = unb64(at);
    return after ? { phase: 'gone', n: 0, after, check } : START;
  }
  const n = Number(at);
  return phase === 'rows' && at !== '' && Number.isSafeInteger(n) && n >= 0
    ? { phase: 'rows', n, after: '', check }
    : START;
}

/** A snapshot listing stopped at its removals: `c1:gone:<after>:<hash>[:<check>]`. */
const GONE_CURSOR = /^c1:gone:[^:]*:([^:]+)(:[gse])?$/;

/** The cursor that skips the removals of a held run, or null when the cursor is not in the gone phase. */
export function skipRemovals(cursor: string | null): string | null {
  const gone = cursor === null ? null : GONE_CURSOR.exec(cursor);
  return gone ? `c1:done::${gone[1]}${gone[2] ?? ''}` : null;
}
