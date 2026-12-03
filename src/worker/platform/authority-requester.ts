// The data-request requester: a signed-in person filing or withdrawing their own request in one org.
import { exists, type GrantCond, tenantSql } from './authority-cond.ts';
import { AuthorityError } from './authority-error.ts';
import type { InsertJoinedOptions } from './authority-joined.ts';
import type { GrantScope, Principal } from './authority-principal.ts';
import type { SqlValue } from './db.ts';

export const rowOf = (columns: string[], values: SqlValue[]): Record<string, SqlValue> =>
  Object.fromEntries(columns.map((c, i) => [c, values[i] ?? null]));

/**
 * The one purpose a requester holds, and the tables it may write (audit rows are always allowed).
 *
 * Why a principal of its own: a holder principal is pinned to one pass, but a request is org-wide and spans
 * every pass the person holds there, and a /me caller has no membership. So the principal is the session
 * user plus the org the request names, the target is the request id, and every write must name that id and
 * `user_id = the principal`; the org comes from the grant row. It files (two inserts) or withdraws (one
 * update of `data_requests`) and does nothing else: no delete, upsert, raw part or other purpose.
 */
export const REQUESTER_PURPOSE = 'org.data_request.requester';
export const REQUESTER_TABLES: readonly string[] = ['data_requests', 'data_request_passes'];

const refuse = (message: string) => new AuthorityError('GRANT_BAD_PRINCIPAL', message);

export function assertRequesterGrant(
  scope: GrantScope,
  p: Principal,
  input: { purpose: string; target?: string | undefined; tables?: readonly string[] | undefined },
): void {
  if (p.kind !== 'requester') {
    if (input.purpose === REQUESTER_PURPOSE)
      throw refuse(`${REQUESTER_PURPOSE} is held by a requester only.`);
    return;
  }
  if (scope !== 'org' || input.purpose !== REQUESTER_PURPOSE)
    throw refuse(`A requester holds ${REQUESTER_PURPOSE} only.`);
  if (input.target === undefined) throw refuse("A requester grant's target is the request id.");
  if (!input.tables || input.tables.some((t) => !REQUESTER_TABLES.includes(t.toLowerCase())))
    throw refuse('A requester grant lists tables, all of them in the request tables.');
}

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

/** What a requester may do at all: insert, or update its request row. `verb` is null for an insert. */
export function requesterGuard(p: Principal, verb: string | null, table: string): void {
  if (p.kind !== 'requester' || verb === null) return;
  const ok = (verb === 'updating' && table === 'data_requests') || verb === 'inserting children';
  if (!ok)
    throw override(`A requester grant only files or withdraws its own request, not ${verb}.`);
}

/** The columns a write names must be the grant's request and the principal's own user. */
export function requesterBind(
  { principal: p, target }: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  set?: Record<string, unknown>,
  inc: string[] = [],
): void {
  if (p.kind !== 'requester') return;
  const t = table.toLowerCase();
  if (t === 'data_request_passes') {
    if (named.request_id !== target) throw override("A requester writes its own request's passes.");
    return;
  }
  if (t !== 'data_requests' || named.id !== target || named.user_id !== p.userId)
    throw override('A requester writes its own request: id is the target and user_id is the user.');
  if (set === undefined) return;
  // An update is a withdraw: those columns only, so state, phase and the erase lease stay the service's.
  const changed = [...Object.keys(set), ...inc];
  if (set.state !== 'withdrawn' || changed.some((c) => !WITHDRAW_COLUMNS.includes(c)))
    throw override(
      `A requester withdraw sets state to withdrawn and only ${WITHDRAW_COLUMNS.join(', ')}.`,
    );
}

const WITHDRAW_COLUMNS = [
  'state',
  'closed_at',
  'closed_by',
  'contact_email',
  'note',
  'row_version',
];
const PASS_COLUMNS = ['pass_ref', 'pass_id', 'scrub_id', 'fence'];

/**
 * A requester's pass rows: only the filing columns, under a request this grant (or the person) owns, and
 * every pass named is in the grant's org and the person's own, as `matchPasses` reads it. The checks
 * are asserts the grant runs before the insert (after the request insert), so a miss refuses the whole batch.
 */
export function requesterPassConds(
  input: { principal: Principal; target?: string | undefined },
  table: string,
  options: InsertJoinedOptions,
): GrantCond[] {
  const p = input.principal;
  if (p.kind !== 'requester') return [];
  requesterBind(input, table, options.parents);
  if (options.columns.some((c) => !PASS_COLUMNS.includes(c)))
    throw override(`A requester's pass rows set only ${PASS_COLUMNS.join(', ')}.`);
  const rows = options.rows ?? [options.values ?? []];
  const ids = new Set<string>();
  for (const [i, c] of options.columns.entries())
    if (c === 'pass_id' || c === 'scrub_id')
      for (const row of rows) {
        const v = row[i];
        if (typeof v === 'string') ids.add(v);
        else if (v !== null && v !== undefined) throw override('A requester names passes by id.');
      }
  const list = [...ids];
  const when: GrantCond[] = [
    exists('data_requests', { id: input.target ?? '', user_id: p.userId }),
  ];
  if (list.length > 0)
    when.push(
      tenantSql(
        `(SELECT COUNT(*) FROM passes x WHERE x.org_id = {org} AND x.id IN (${list.map(() => '?').join(', ')})
          AND (x.owner_user_id = ? OR x.holder_email IN (SELECT email FROM user_emails WHERE user_id = ?))) = ?`,
        [...list, p.userId, p.userId, list.length],
      ),
    );
  return when;
}
