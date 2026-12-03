// The data-request requester: a signed-in person filing or withdrawing their own request in one org.
import { AuthorityError } from './authority-error.ts';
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
  changed: string[] = [],
): void {
  if (p.kind !== 'requester') return;
  const t = table.toLowerCase();
  if (t === 'data_request_passes') {
    if (named.request_id !== target) throw override("A requester writes its own request's passes.");
    return;
  }
  if (t !== 'data_requests' || named.id !== target || named.user_id !== p.userId)
    throw override('A requester writes its own request: id is the target and user_id is the user.');
  if (changed.some((c) => ['id', 'user_id', 'org_id'].includes(c)))
    throw override('A requester withdraw changes no key column.');
}
