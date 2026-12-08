import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all } from '../../platform/db.ts';
import type { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

/**
 * One scoped route, driven from an org A org sign-on session.
 * `{kind}` in `path` and `body` is the id of the resource of that kind; `{org}` is the org's id.
 */
export interface FenceRow {
  method: string;
  path: string;
  body?: unknown;
  /** Needs an `Idempotency-Key` header. */
  idem?: boolean;
  /** Table and kind of the org B row the refused call must leave as it was. */
  watch?: [table: string, kind: string];
  /** A create route that takes the org (body or query): this table gains no row from the refused call. */
  count?: string;
  /** The same refusal whichever org is named (a scope or principal rule, not a lookup): org B and its org A twin both get it. */
  same?: [status: number, code: string];
}

export const CLOSED: [number, string] = [403, 'ORG_SSO_SCOPE'];

type Kit = ReturnType<typeof orgBFenceKit>;
type Ids = Record<string, string>;

/** The route as the snapshot prints it: `/api/v1` stripped, every parameter `:p`, no query. */
export function routeKey(method: string, path: string): string {
  const bare = (path.split('?')[0] ?? '')
    .replace(/^\/api\/v1/, '')
    .replace(/\{\w+\}|:\w+/g, ':p')
    .replace(/\/$/, '');
  return `${method.toUpperCase()} ${bare}`;
}

const fill = (text: string, ids: Ids, org: string) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => (k === 'org' ? org : (ids[k] ?? '')));

/**
 * Every row twice. Org B: refused (404, or the row's `same` refusal) and nothing changes. Org A twin:
 * the same call on org A's own resource is not a 404 (the route exists and found the row), and not
 * a scope refusal unless the row is `same`; a `same` row gets the same refusal for org A, which
 * proves it is the scope layer that answers.
 */
export function fenceTable(
  fence: Kit,
  title: string,
  rows: readonly FenceRow[],
  theirs: Ids,
  mine: Ids,
) {
  const { s, st } = fence;
  const countOf = async (table: string) =>
    (await all<{ n: number }>(s.kit.env.DB, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0;
  const send = (row: FenceRow, ids: Ids, org: string) =>
    s.call(
      row.method,
      fill(row.path, ids, org),
      row.body === undefined ? undefined : JSON.parse(fill(JSON.stringify(row.body), ids, org)),
      row.idem ? { ...st.headers, 'idempotency-key': crypto.randomUUID() } : st.headers,
    );

  describe(`${title}: org B from an org A session`, () => {
    it.each(rows)('$method $path is refused and changes nothing', async (row) => {
      const watched = row.watch ? [row.watch[0], theirs[row.watch[1]] ?? ''] : undefined;
      expect(watched?.[1] ?? 'none', `no org B ${row.watch?.[1]} seeded`).not.toBe('');
      const before = watched ? await fence.snap(watched[0] ?? '', watched[1] ?? '') : '';
      const rowsBefore = row.count ? await countOf(row.count) : 0;
      const response = await send(row, theirs, st.orgB);
      if (row.same) await expectProblem(response, row.same[0], row.same[1]);
      else expect(response.status, await response.clone().text()).toBe(404);
      if (watched) expect(await fence.snap(watched[0] ?? '', watched[1] ?? '')).toBe(before);
      if (row.count) expect(await countOf(row.count)).toBe(rowsBefore);
    });
  });

  describe(`${title}: org A twin`, () => {
    it.each(rows)('$method $path on org A reaches the route', async (row) => {
      const response = await send(row, mine, st.orgA);
      const text = await response.clone().text();
      if (row.same) return expectProblem(response, row.same[0], row.same[1]);
      // A 401 or 403 means org A never reached the handler, so org B's 404 would prove nothing.
      expect([200, 201, 202, 204, 400, 409, 412, 422], text).toContain(response.status);
    });
  });
}
