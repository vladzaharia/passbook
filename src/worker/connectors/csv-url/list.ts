import type { ConnectionLinkedPort, UpstreamRecord } from '../types.ts';
import { type Cursor, decode, encode } from './cursor.ts';

export const PAGE = 200;
const LINKED_PAGE = 500;

type Log = (event: string, data?: Record<string, string | number>) => void;

interface Listed {
  changes: { ref: string; record?: UpstreamRecord; missing?: boolean }[];
  cursor: string;
  hasMore: boolean;
}

export interface SheetRows {
  rows: { ref: string; record: UpstreamRecord }[];
  hash: string;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Linked refs the sheet does not list, sorted. Nothing when the sheet is empty or shares no ref with the
 * link set: a wrong sheet or a renamed ID column must not remove every pass.
 */
async function goneRefs(
  linked: ConnectionLinkedPort,
  present: ReadonlySet<string>,
  log: Log,
): Promise<string[]> {
  const gone: string[] = [];
  let shared = 0;
  let total = 0;
  for (let after = ''; ; ) {
    const page = await linked.refs(after, LINKED_PAGE);
    for (const ref of page) {
      total++;
      if (present.has(ref)) shared++;
      else gone.push(ref);
    }
    const last = page[page.length - 1];
    if (page.length < LINKED_PAGE || last === undefined) break;
    after = last;
  }
  if (gone.length === 0) return [];
  if (present.size === 0) {
    log('csv_empty_sheet', { code: 'CSV_EMPTY_SHEET', linked: total });
    return [];
  }
  if (shared === 0) {
    log('csv_no_linked_match', { code: 'CSV_NO_LINKED_MATCH', linked: total });
    return [];
  }
  return gone.sort(byCode);
}

/** Every row of the sheet, then the linked refs it lost; a finished sheet lists nothing. */
export async function list(
  sheet: SheetRows,
  cursor: string | null,
  linked: ConnectionLinkedPort | undefined,
  log: Log,
): Promise<Listed> {
  const at: Cursor = decode(cursor, sheet.hash);
  const out = (next: Cursor, changes: Listed['changes'], hasMore: boolean): Listed => ({
    changes,
    cursor: encode(next, sheet.hash),
    hasMore,
  });
  if (at.phase === 'rows') {
    const page = sheet.rows.slice(at.n, at.n + PAGE);
    const n = at.n + page.length;
    const changes = page.map((r) => ({ ref: r.ref, record: r.record }));
    if (n < sheet.rows.length) return out({ phase: 'rows', n, after: '' }, changes, true);
    if (!linked) return out({ phase: 'done', n: 0, after: '' }, changes, false);
    return out({ phase: 'gone', n: 0, after: '' }, changes, true);
  }
  if (at.phase === 'done' || !linked) return out({ phase: 'done', n: 0, after: '' }, [], false);
  const gone = (await goneRefs(linked, new Set(sheet.rows.map((r) => r.ref)), log)).filter(
    (ref) => ref > at.after,
  );
  const page = gone.slice(0, PAGE);
  const last = page[page.length - 1];
  const changes = page.map((ref) => ({ ref, missing: true }));
  if (last === undefined || gone.length <= PAGE)
    return out({ phase: 'done', n: 0, after: '' }, changes, false);
  return out({ phase: 'gone', n: 0, after: last }, changes, true);
}
