import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { Row } from './evaluate.ts';

/** Who the lesson runs for; the check reads this organization's rows. */
export interface EntityScope {
  orgId: string;
}

/**
 * One kind of thing a check can read. `roots` are the feature's own query-key prefixes: a row
 * already on screen counts at once. `refresh` fetches the list fresh after a mutation, into the
 * lesson's own key, so a check never waits for a page that is not mounted.
 */
export interface EntityAdapter {
  roots: readonly QueryKey[];
  read(qc: QueryClient, scope: EntityScope): readonly Row[];
  refresh(qc: QueryClient, scope: EntityScope): Promise<readonly Row[]>;
}

interface AdapterConfig {
  kind: string;
  roots: readonly QueryKey[];
  /** Which of the feature's cached queries hold rows of this kind (a list, a detail), by key. */
  accept?: (key: QueryKey) => boolean;
  /** Whether a row counts; a revoked key, say, is as good as absent. */
  rowOk?: (row: Row) => boolean;
  fetch(scope: EntityScope, signal: AbortSignal): Promise<unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The rows inside a cached answer: a list, a page `{ items }`, infinite pages, or one detail row. */
export function rowsOf(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter(isRecord);
  if (!isRecord(data)) return [];
  if (Array.isArray(data.pages)) return data.pages.flatMap(rowsOf);
  if (Array.isArray(data.items)) return data.items.filter(isRecord);
  return typeof data.id === 'string' ? [data] : [];
}

const lessonKey = (kind: string, scope: EntityScope) => ['lesson', 'entity', kind, scope.orgId];

/** Rows by id, so a row in two caches counts once: the later `updatedAt` wins, else the first seen. */
function unique(rows: readonly Row[]): Row[] {
  const seen = new Map<unknown, Row>();
  for (const r of rows) {
    const had = seen.get(r.id);
    if (!had || Number(r.updatedAt) > Number(had.updatedAt)) seen.set(r.id, r);
  }
  return [...seen.values()];
}

export function createAdapter(cfg: AdapterConfig): EntityAdapter {
  const accept = cfg.accept ?? (() => true);
  const rowOk = cfg.rowOk ?? (() => true);
  /** Rows of another organization (a platform admin who switched orgs) never count. */
  const mine = (rows: readonly Row[], scope: EntityScope) =>
    rows.filter((r) => (typeof r.orgId !== 'string' || r.orgId === scope.orgId) && rowOk(r));
  return {
    roots: cfg.roots,
    read(qc, scope) {
      const fromFeature = cfg.roots.flatMap((root) =>
        qc
          .getQueriesData({ queryKey: root })
          .filter(([key]) => accept(key))
          .flatMap(([, data]) => rowsOf(data)),
      );
      return unique(
        mine([...fromFeature, ...rowsOf(qc.getQueryData(lessonKey(cfg.kind, scope)))], scope),
      );
    },
    async refresh(qc, scope) {
      const data = await qc.fetchQuery({
        queryKey: lessonKey(cfg.kind, scope),
        queryFn: ({ signal }) => cfg.fetch(scope, signal),
        staleTime: 0,
        gcTime: 60_000,
      });
      return mine(rowsOf(data), scope);
    },
  };
}
