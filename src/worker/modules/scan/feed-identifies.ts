import type { ScanIdentifyRow } from '../../../shared/contracts/scan-identify.ts';
import type { ScanRecordDto } from '../../../shared/contracts/scanners.ts';
import type { ApiKeyAuth, SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  type ConsoleCursorScope,
  decodeConsoleCursor,
  encodeConsoleCursor,
  type ScanCursorPosition,
} from './console-cursor.ts';
import { listScanFeed, listScanRecords } from './feed.ts';
import { captureConsoleFeed, consoleReadAuthority } from './feed-console-page.ts';
import { consoleRows, feedRow } from './feed-identify-rows.ts';
import { passCurrent } from './feed-identify-titles.ts';
import { assertFeedKey, type ConsoleAuthority, type Feed } from './feed-projection.ts';
import { getApiKeyFeedStatus, type ScanLogFilter } from './repo-feed.ts';
import {
  type IdentifyFilter,
  type IdentifyRaw,
  identifyOrgOf,
  listIdentifyRows,
} from './repo-identifies.ts';
import { apiKeyReadAuthority } from './repo-read-authority.ts';

type Kind = 'identify' | 'all';

const filterOf = (f: ScanLogFilter): IdentifyFilter => ({
  scannerId: f.scannerId,
  staffId: f.staffId,
  passId: f.passId,
  templateId: f.templateId,
  outcome: f.outcome,
  q: f.q,
  reason: f.reason,
  from: f.from,
  to: f.to,
  eventId: f.eventId,
  limit: f.limit,
});

/** Newest first: is `a` strictly older than `b`. */
const olderThan = (a: ScanCursorPosition, b: ScanCursorPosition) =>
  a.at < b.at || (a.at === b.at && a.id < b.id);

/** Rows read and, when the read stopped short of the end, where an unread remainder starts after. */
interface IdentifyRead {
  rows: IdentifyRaw[];
  bound?: ScanCursorPosition | null;
}

/** How far a key's pass filter reads for one page before it hands back a continuation. */
export const identifyScanBounds = { rounds: 10, rows: 200 };

interface Source<T> {
  items: T[];
  /** Where an unread remainder starts after: set when the source has more. */
  resume: ScanCursorPosition | null;
}

/**
 * Merge two newest-first pages. A source with more rows bounds the merge at its own boundary,
 * so nothing from the other source older than that is shown before the unread rows.
 */
function merge<A extends ScanCursorPosition, B extends ScanCursorPosition>(
  a: Source<A>,
  b: Source<B>,
  limit: number,
): { items: (A | B)[]; next: ScanCursorPosition | null } {
  const bounds = [a.resume, b.resume].filter((p): p is ScanCursorPosition => p !== null);
  const cutoff = bounds.reduce<ScanCursorPosition | null>(
    (best, p) => (best === null || olderThan(best, p) ? p : best),
    null,
  );
  const all = [...a.items, ...b.items]
    .sort((x, y) => (olderThan(x, y) ? 1 : olderThan(y, x) ? -1 : 0))
    .filter((x) => !cutoff || !olderThan(x, cutoff));
  const items = all.slice(0, limit);
  const last = items.at(-1);
  if (all.length > limit && last) return { items, next: { at: last.at, id: last.id } };
  return { items, next: cutoff };
}

async function identifyPage<T>(
  limit: number,
  position: ScanCursorPosition | undefined,
  read: (after: ScanCursorPosition | undefined, size: number) => Promise<IdentifyRead>,
  map: (rows: IdentifyRaw[]) => Promise<T[]>,
): Promise<{ items: T[]; resume: ScanCursorPosition | null }> {
  const { rows, bound } = await read(position, limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: await map(page),
    resume: rows.length > limit && last ? { at: last.at, id: last.id } : (bound ?? null),
  };
}

/** The scan page's continuation token for a merged position, as `recordPage` and `listScanFeed` expect. */
const scanScope = (scope: ConsoleCursorScope): ConsoleCursorScope => {
  const { kind: _kind, ...rest } = scope;
  return rest;
};

async function activity<S extends { id: string; at: number }, I extends ScanCursorPosition>(
  ctx: ServiceContext,
  scope: ConsoleCursorScope,
  filter: ScanLogFilter,
  readScans: (filter: ScanLogFilter) => Promise<{ items: S[]; nextCursor: string | null }>,
  readIdentifies: (after: ScanCursorPosition | undefined, size: number) => Promise<IdentifyRead>,
  map: (rows: IdentifyRaw[]) => Promise<I[]>,
) {
  const outer = { ...scope, kind: 'all' as const };
  const position =
    filter.cursor !== undefined ? await decodeConsoleCursor(ctx, outer, filter.cursor) : undefined;
  const scanFilter: ScanLogFilter = {
    ...filter,
    cursor: position ? await encodeConsoleCursor(ctx, scanScope(scope), position) : undefined,
  };
  const scans = await readScans(scanFilter);
  const identifies = await identifyPage(filter.limit, position, readIdentifies, map);
  const resume = scans.nextCursor
    ? await decodeConsoleCursor(ctx, scanScope(scope), scans.nextCursor)
    : null;
  const merged = merge<S, I>({ items: scans.items, resume }, identifies, filter.limit);
  return {
    items: merged.items,
    nextCursor: merged.next ? await encodeConsoleCursor(ctx, outer, merged.next) : null,
  };
}

/** `GET /scans?kind=identify|all` for a Console member. */
export async function listConsoleActivity(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: ConsoleAuthority,
  filter: ScanLogFilter,
  kind: Kind,
) {
  const actor = await captureConsoleFeed(ctx, session, authority);
  const scope: ConsoleCursorScope = {
    auth: session,
    orgId: authority.orgId,
    mode: authority.mode,
    filters: filter,
    operation: 'list',
  };
  const readIdentifies = async (after: ScanCursorPosition | undefined, size: number) => {
    const { authorized, rows } = await listIdentifyRows(
      ctx.env.DB,
      consoleReadAuthority(ctx, actor),
      { ...filterOf(filter), policy: true, now: ctx.clock.now(), after, limit: size },
    );
    if (!authorized) throw new ForbiddenError();
    return { rows };
  };
  const mapRows = (rows: IdentifyRaw[]) => consoleRows(ctx, rows, actor.role);
  if (kind === 'all')
    return activity<ScanRecordDto, ScanIdentifyRow & ScanCursorPosition>(
      ctx,
      scope,
      filter,
      (f) => listScanRecords(ctx, session, authority, f),
      readIdentifies,
      mapRows,
    );
  const outer = { ...scope, kind };
  const position =
    filter.cursor !== undefined ? await decodeConsoleCursor(ctx, outer, filter.cursor) : undefined;
  const page = await identifyPage(filter.limit, position, readIdentifies, mapRows);
  return {
    items: page.items,
    nextCursor: page.resume ? await encodeConsoleCursor(ctx, outer, page.resume) : null,
  };
}

/** `GET /scans?kind=identify|all` for an API key: ids only. */
export async function listKeyActivity(
  ctx: ServiceContext,
  auth: ApiKeyAuth,
  filter: ScanLogFilter,
  kind: Kind,
) {
  const orgId = auth.orgId ?? filter.orgId;
  const scoped = { ...filter, orgId, mode: auth.mode };
  const scope: ConsoleCursorScope = {
    auth,
    orgId,
    mode: auth.mode,
    filters: scoped,
    operation: 'list',
  };
  const readIdentifies = async (after: ScanCursorPosition | undefined, size: number) => {
    const now = ctx.clock.now();
    const read = (from: ScanCursorPosition | undefined, limit: number) =>
      listIdentifyRows(ctx.env.DB, apiKeyReadAuthority(auth, orgId, now), {
        ...filterOf(scoped),
        // The scan feed matches these after projection: never in SQL.
        q: undefined,
        staffId: undefined,
        passId: undefined,
        policy: true,
        now,
        after: from,
        limit,
      });
    const refuse = async () => {
      assertFeedKey(await getApiKeyFeedStatus(ctx.env.DB, auth, scoped, now));
      throw new ForbiddenError();
    };
    if (scoped.staffId) {
      // As the scan feed: a key never filters by staff.
      assertFeedKey(await getApiKeyFeedStatus(ctx.env.DB, auth, scoped, now));
      return { rows: [] };
    }
    if (!scoped.passId) {
      const { authorized, rows } = await read(after, size);
      return authorized ? { rows } : refuse();
    }
    const matched: IdentifyRaw[] = [];
    let from = after;
    let bound: ScanCursorPosition | null = null;
    for (let round = 0; round < identifyScanBounds.rounds && matched.length < size; round += 1) {
      const { authorized, rows } = await read(from, identifyScanBounds.rows);
      if (!authorized) return refuse();
      matched.push(...rows.filter((r) => r.pass_id === scoped.passId && passCurrent(r)));
      const last = rows.at(-1);
      if (rows.length < identifyScanBounds.rows || !last) {
        bound = null;
        break;
      }
      // Stopped short of the end: the next page resumes after the last row read, never skipping.
      from = { at: last.at, id: last.id };
      bound = from;
    }
    return { rows: matched.slice(0, size), bound: matched.length >= size ? null : bound };
  };
  const mapRows = async (rows: IdentifyRaw[]) => rows.map(feedRow);
  if (kind === 'all')
    return activity<Feed, ReturnType<typeof feedRow>>(
      ctx,
      scope,
      scoped,
      (f) => listScanFeed(ctx, auth, f),
      readIdentifies,
      mapRows,
    );
  const outer = { ...scope, kind };
  const position =
    scoped.cursor !== undefined ? await decodeConsoleCursor(ctx, outer, scoped.cursor) : undefined;
  const page = await identifyPage(scoped.limit, position, readIdentifies, mapRows);
  return {
    items: page.items,
    nextCursor: page.resume ? await encodeConsoleCursor(ctx, outer, page.resume) : null,
  };
}

export const loadIdentifyOrg = (ctx: ServiceContext, id: string) => identifyOrgOf(ctx.env.DB, id);

/** One identify row under the Console fence. */
export async function identifyRecord(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: ConsoleAuthority,
  id: string,
): Promise<ScanIdentifyRow> {
  const actor = await captureConsoleFeed(ctx, session, authority);
  const { authorized, rows } = await listIdentifyRows(
    ctx.env.DB,
    consoleReadAuthority(ctx, actor),
    { id, policy: true, now: ctx.clock.now(), limit: 1 },
  );
  const [row] = rows;
  if (!authorized || !row) throw new NotFoundError('Scan not found.', 'SCAN_NOT_FOUND');
  const [shown] = await consoleRows(ctx, [row], actor.role);
  if (!shown) throw new NotFoundError('Scan not found.', 'SCAN_NOT_FOUND');
  return shown;
}

/** One identify row for an API key: ids only, as the key feed shows it. */
export async function identifyKeyRecord(ctx: ServiceContext, auth: ApiKeyAuth, id: string) {
  const orgId = await identifyOrgOf(ctx.env.DB, id);
  if (!orgId || (auth.orgId && auth.orgId !== orgId))
    throw new NotFoundError('Scan not found.', 'SCAN_NOT_FOUND');
  const now = ctx.clock.now();
  const { authorized, rows } = await listIdentifyRows(
    ctx.env.DB,
    apiKeyReadAuthority(auth, orgId, now),
    { id, policy: true, now, limit: 1 },
  );
  if (!authorized) {
    assertFeedKey(
      await getApiKeyFeedStatus(ctx.env.DB, auth, { orgId, mode: auth.mode, limit: 1 }, now),
    );
    throw new NotFoundError('Scan not found.', 'SCAN_NOT_FOUND');
  }
  const [row] = rows;
  if (!row) throw new NotFoundError('Scan not found.', 'SCAN_NOT_FOUND');
  return feedRow(row);
}
