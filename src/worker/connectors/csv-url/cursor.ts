import { b64, unb64 } from '../file-upload/cursor.ts';

/** `rows` emits the sheet page by page, `gone` the linked refs it no longer lists, `done` nothing. */
export type Phase = 'rows' | 'gone' | 'done';

export interface Cursor {
  phase: Phase;
  /** Rows phase: the next page of the sheet. */
  n: number;
  /** Gone phase: the last ref emitted; the next page starts after it. Empty at the start. */
  after: string;
}

const START: Cursor = { phase: 'rows', n: 0, after: '' };

/** `c1:rows:<n>:<hash>`, `c1:gone:<b64 after>:<hash>`, `c1:done::<hash>`. */
export function encode(c: Cursor, hash: string): string {
  if (c.phase === 'rows') return `c1:rows:${c.n}:${hash}`;
  if (c.phase === 'gone') return `c1:gone:${c.after ? b64(c.after) : ''}:${hash}`;
  return `c1:done::${hash}`;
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
      ? { phase: 'rows', n, after: '' }
      : START;
  }
  const [tag, phase, at, seen, extra] = parts;
  if (tag !== 'c1' || seen !== hash || extra !== undefined || at === undefined) return START;
  if (phase === 'done') return at === '' ? { phase: 'done', n: 0, after: '' } : START;
  if (phase === 'gone') {
    if (at === '') return { phase: 'gone', n: 0, after: '' };
    const after = unb64(at);
    return after ? { phase: 'gone', n: 0, after } : START;
  }
  const n = Number(at);
  return phase === 'rows' && at !== '' && Number.isSafeInteger(n) && n >= 0
    ? { phase: 'rows', n, after: '' }
    : START;
}
