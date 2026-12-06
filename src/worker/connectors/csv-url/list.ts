import type { ConnectionLinkedPort, UpstreamRecord } from '../types.ts';
import { type Check, type Cursor, decode, encode } from './cursor.ts';

export const PAGE = 200;
const LINKED_PAGE = 500;

type Log = (event: string, data?: Record<string, string | number>) => void;

interface Listed {
  changes: { ref: string; record?: UpstreamRecord; missing?: boolean }[];
  cursor: string;
  hasMore: boolean;
  note?: string;
  /** Linked refs still to report as missing, this page included. */
  missingTotal?: number;
}

export interface SheetRows {
  rows: { ref: string; record: UpstreamRecord }[];
  hash: string;
  /** A row had fewer cells than the ID column needs: its ID cannot be told from a removal. */
  short?: boolean;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const NOTE: Partial<Record<Check, string>> = {
  skip: "CSV_NO_LINKED_MATCH: Removals stay paused until the connection's source settings or mapping change.",
  empty: 'CSV_EMPTY_SHEET: Removals are paused while the sheet has no rows.',
};
const SHORT_NOTE = 'CSV_ROW_SHORT: Removals paused: a row is shorter than the ID column.';

/** Every linked ref after `after`, in order, and how many of them the sheet lists (IDs compared trimmed). */
async function walkLinked(
  linked: ConnectionLinkedPort,
  present: ReadonlySet<string>,
): Promise<{ gone: string[]; shared: number; total: number }> {
  const gone: string[] = [];
  let shared = 0;
  let total = 0;
  for (let after = ''; ; ) {
    const page = await linked.refs(after, LINKED_PAGE);
    for (const ref of page) {
      total++;
      if (present.has(ref.trim())) shared++;
      else gone.push(ref);
    }
    const last = page[page.length - 1];
    if (page.length < LINKED_PAGE || last === undefined) break;
    after = last;
  }
  return { gone, shared, total };
}

/**
 * Whether removals may run for this sheet version. Nothing when the sheet is empty or shares no ref with
 * the link set: a wrong sheet or a renamed ID column must not remove every pass.
 */
async function overlap(
  linked: ConnectionLinkedPort,
  present: ReadonlySet<string>,
  log: Log,
): Promise<{ check: 'go' | 'skip' | 'empty'; walk: { gone: string[]; total: number } }> {
  const { gone, shared, total } = await walkLinked(linked, present);
  if (gone.length > 0 && present.size === 0) {
    log('csv_empty_sheet', { code: 'CSV_EMPTY_SHEET', linked: total });
    return { check: 'empty', walk: { gone: [], total } };
  }
  if (gone.length > 0 && shared === 0) {
    log('csv_no_linked_match', { code: 'CSV_NO_LINKED_MATCH', linked: total });
    return { check: 'skip', walk: { gone: [], total } };
  }
  return { check: 'go', walk: { gone, total } };
}

/**
 * Every row of the sheet, then the linked refs it lost; a finished sheet lists nothing. The overlap check is
 * decided on a page of its own ahead of the rows, before the rows can create passes that would count as overlap.
 */
export async function list(
  sheet: SheetRows,
  cursor: string | null,
  linked: ConnectionLinkedPort | undefined,
  log: Log,
): Promise<Listed> {
  const at: Cursor = decode(cursor, sheet.hash);
  const present = new Set(sheet.rows.map((r) => r.ref));
  const removals = linked && !sheet.short ? linked : undefined;
  const out = (
    next: Cursor,
    changes: Listed['changes'],
    hasMore: boolean,
    extra: Pick<Listed, 'note' | 'missingTotal'> = {},
  ): Listed => ({ changes, cursor: encode(next, sheet.hash), hasMore, ...extra });
  const finished = (check: Check) => ({ phase: 'done', n: 0, after: '', check }) as const;
  if (at.phase === 'rows') {
    let check = at.check;
    let note: string | undefined;
    if (sheet.short && at.n === 0) note = SHORT_NOTE;
    // The verdict is its own page: stored before any row can create a pass that would count as overlap.
    if (removals && check === 'unknown' && at.n === 0) {
      check = (await overlap(removals, present, log)).check;
      return out({ phase: 'rows', n: 0, after: '', check }, [], true);
    }
    if (at.n === 0 && check !== 'unknown') note ??= NOTE[check];
    const page = sheet.rows.slice(at.n, at.n + PAGE);
    const n = at.n + page.length;
    const changes = page.map((r) => ({ ref: r.ref, record: r.record }));
    const extra = note ? { note } : {};
    if (n < sheet.rows.length)
      return out({ phase: 'rows', n, after: '', check }, changes, true, extra);
    if (!removals || check === 'skip' || check === 'empty')
      return out(finished(check), changes, false, extra);
    return out({ phase: 'gone', n: 0, after: '', check }, changes, true, extra);
  }
  if (at.phase === 'done' || !removals || at.check === 'skip' || at.check === 'empty')
    return out(finished(at.check), [], false);
  const walked = await overlap(removals, present, log);
  if (at.check === 'unknown' && walked.check !== 'go')
    return out(finished(walked.check), [], false);
  const gone = walked.walk.gone.sort(byCode).filter((ref) => ref > at.after);
  const page = gone.slice(0, PAGE);
  const last = page[page.length - 1];
  const changes = page.map((ref) => ({ ref, missing: true }));
  const extra = { missingTotal: gone.length };
  if (last === undefined || gone.length <= PAGE) return out(finished('go'), changes, false, extra);
  return out({ phase: 'gone', n: 0, after: last, check: 'go' }, changes, true, extra);
}
