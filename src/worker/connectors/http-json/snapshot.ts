import type { ConnectorContext, ConnectorDefinition } from '../types.ts';
import type { Config, Secrets } from './config.ts';
import { b64urlDecode, b64urlEncode, type CursorState, encodeCursor } from './cursor.ts';

// A full listing that is not incremental shows every live record on every pass, so a linked ref that two
// complete passes in a row did not list is gone. "Listed" is read from passes.last_synced_at, which the
// core stamps for every applied record, changed or not: nothing is stored per record.

type Ctx = ConnectorContext<Config, Secrets>;
type Listed = Awaited<ReturnType<NonNullable<ConnectorDefinition<Config, Secrets>['listChanges']>>>;

const PAGE = 200;
const EMPTY_NOTE = 'REST_EMPTY_LIST: Removals are paused while the list comes back empty.';
const NO_MATCH_NOTE =
  'REST_NO_LINKED_MATCH: Removals are paused: no listed record matches a linked pass. Check the Record ID setting.';

/** A listing that learns of removals: a full, non-incremental list. */
export const snapshotList = (c: Config): boolean =>
  c.list !== undefined && c.list.listing === 'full' && c.list.incremental === undefined;

/**
 * The pass marks a cursor carries while the listing runs. Only with a linked port: under `keep` nothing
 * is tracked. A cursor that is mid-pass without a start (one from before this existed) carries none, so
 * that pass ends without a mark and the next one starts clean.
 */
export function carry(
  ctx: Ctx,
  state: CursorState,
  listedNow: number,
): Pick<CursorState, 'f' | 'g' | 't'> {
  if (!ctx.linked) return {};
  const f = state.f ?? (state.p === null ? ctx.now() : undefined);
  return {
    ...(f === undefined ? {} : { f, t: (state.t ?? 0) + listedNow }),
    ...(state.g === undefined ? {} : { g: state.g }),
  };
}

/**
 * The listing reached its end, whole. The first complete pass only becomes the reference (`g`); later ones
 * go on to the removals phase, which is its own call, after this page was applied and stamped.
 */
export function endOfPass(
  marks: Pick<CursorState, 'f' | 'g' | 't'>,
  base: Pick<CursorState, 'h' | 'w'>,
): { cursor: string; hasMore: boolean } {
  const { f, g } = marks;
  if (f === undefined || g === undefined) {
    const mark = f ?? g;
    return {
      cursor: encodeCursor({ p: null, ...base, ...(mark === undefined ? {} : { g: mark }) }),
      hasMore: false,
    };
  }
  return { cursor: encodeCursor({ p: null, ...base, ...marks, x: '' }), hasMore: true };
}

/** The cursor of a held removals phase that was discarded: the pass counts as done. */
export function skipped(cursor: CursorState): CursorState | null {
  if (cursor.x === undefined) return null;
  const g = cursor.f ?? cursor.g;
  return {
    p: null,
    ...(cursor.h === undefined ? {} : { h: cursor.h }),
    ...(g === undefined ? {} : { g }),
  };
}

/**
 * One page of the linked refs the last two complete passes did not list. The guards run on its first page:
 * an empty list or one that shares no ref with the linked passes (a wrong path or a renamed ID) removes
 * nothing. Either way the pass counts as complete, so `g` moves to its start only when this phase ends.
 */
export async function gone(ctx: Ctx, state: CursorState): Promise<Listed> {
  const { linked } = ctx;
  const { f, g } = state;
  const hold = state.h === undefined ? {} : { h: state.h };
  const done = (note?: string): Listed => ({
    changes: [],
    cursor: encodeCursor({ p: null, ...hold, ...(f === undefined ? {} : { g: f }) }),
    hasMore: false,
    ...(note ? { note } : {}),
  });
  if (!linked || f === undefined || g === undefined) return done();
  if (state.x === '') {
    const now = await linked.counts(f);
    if (now.linked > 0 && (state.t ?? 0) === 0) {
      ctx.log('rest.empty_list', { code: 'REST_EMPTY_LIST', linked: now.linked });
      return done(EMPTY_NOTE);
    }
    if (now.linked > 0 && now.seen === 0) {
      ctx.log('rest.no_linked_match', { code: 'REST_NO_LINKED_MATCH', linked: now.linked });
      return done(NO_MATCH_NOTE);
    }
  }
  const total = (await linked.counts(g)).unseen;
  const refs =
    total === 0 ? [] : await linked.unseen(state.x ? b64urlDecode(state.x) : '', PAGE, g);
  const last = refs[refs.length - 1];
  const changes = refs.map((ref) => ({ ref, missing: true as const }));
  if (last === undefined || refs.length < PAGE) {
    return { ...done(), changes, ...(changes.length > 0 ? { missingTotal: total } : {}) };
  }
  return {
    changes,
    cursor: encodeCursor({ p: null, ...hold, f, g, t: state.t ?? 0, x: b64urlEncode(last) }),
    hasMore: true,
    missingTotal: total,
  };
}
