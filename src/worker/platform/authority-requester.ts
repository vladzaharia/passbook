// The data-request requester: a signed-in person filing or withdrawing their own request in one org.

import { DATA_REQUEST_DUE_DAYS } from '../../shared/contracts/data-requests.ts';
import { assertDistinctColumns } from './authority-checks.ts';
import { exists, type GrantCond, tenantSql } from './authority-cond.ts';
import { AuthorityError } from './authority-error.ts';
import { Cond } from './authority-expr.ts';
import type { InsertJoinedOptions } from './authority-joined.ts';
import type { GrantScope, Principal } from './authority-principal.ts';
import type { SqlValue } from './db.ts';

export function rowOf(columns: string[], values: SqlValue[]): Record<string, SqlValue> {
  assertDistinctColumns(columns);
  return Object.fromEntries(columns.map((c, i) => [c, values[i] ?? null]));
}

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

/** The grant a requester's lineage conditions are asserted on. */
type Lineage = { assert(reason: 'lineage', conds: GrantCond[]): unknown };

/** What `requesterBind` also reads: an insert's `from`, an update's `set` and `inc`. */
export interface BindExtra {
  from?: unknown;
  set?: Record<string, unknown> | undefined;
  inc?: string[] | undefined;
}

const FILE_COLUMNS = [
  'id',
  'user_id',
  'kind',
  'state',
  'phase',
  'note',
  'created_at',
  'due_at',
  'row_version',
  'subject_key',
  'erase_lease_until',
];
/** The caller read its clock before it made the grant. */
const CLOCK_SLACK_MS = 60_000;
const DAY = 86_400_000;
/** How long an erasure waits before the erase job may start it. */
export const ERASE_GRACE_MS = 15 * 60_000;

/**
 * The columns a write names must be the grant's request and the principal's own user. A filing returns the
 * person-holds-a-pass condition, asserted on `lineage`.
 */
export function requesterBind(
  { principal: p, target }: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  now: number,
  { from, set, inc = [] }: BindExtra = {},
  lineage?: Lineage,
): void {
  if (p.kind !== 'requester') return;
  const t = table.toLowerCase();
  if (t === 'data_request_passes') {
    if (named.request_id !== target) throw override("A requester writes its own request's passes.");
    return;
  }
  if (t !== 'data_requests' || named.id !== target || named.user_id !== p.userId)
    throw override('A requester writes its own request: id is the target and user_id is the user.');
  if (set === undefined) {
    requesterFiling(named, now, from);
    lineage?.assert('lineage', [requesterHoldsPass(p.userId)]);
    return;
  }
  // An update is a withdraw: those columns only, so state, phase and the erase lease stay the service's.
  const changed = [...Object.keys(set), ...inc];
  if (set.state !== 'withdrawn' || changed.some((c) => !WITHDRAW_COLUMNS.includes(c)))
    throw override(
      `A requester withdraw sets state to withdrawn and only ${WITHDRAW_COLUMNS.join(', ')}.`,
    );
  if (
    Object.keys(set).includes('row_version') ||
    inc.some((c) => c !== 'row_version') ||
    (set.closed_by !== undefined && set.closed_by !== `u:${p.userId}`) ||
    (set.contact_email ?? null) !== null ||
    (set.note ?? null) !== null
  )
    throw override('A requester withdraw closes as the user and clears the email and note.');
  requesterWithdrawable(named, now);
}

/** A new request: the filing columns, open, or an erasure still inside its grace. Never a copied row. */
function requesterFiling(named: Record<string, unknown>, now: number, from: unknown): void {
  if (from !== undefined) throw override('A requester files its own values; it copies no row.');
  const bad = Object.keys(named).filter((c) => !FILE_COLUMNS.includes(c));
  if (bad.length > 0) throw override(`A requester files only ${FILE_COLUMNS.join(', ')}.`);
  const created = named.created_at;
  if (
    typeof created !== 'number' ||
    created > now ||
    created < now - CLOCK_SLACK_MS ||
    named.due_at !== created + DATA_REQUEST_DUE_DAYS * DAY
  )
    throw override('A requester files at the current time, due on the standard day count.');
  const lease = named.erase_lease_until;
  const open = named.state === 'open' && named.phase == null && lease == null;
  const grace =
    named.state === 'erasing' &&
    named.kind === 'erasure' &&
    named.phase === 'passes' &&
    typeof lease === 'number' &&
    lease >= now + ERASE_GRACE_MS - CLOCK_SLACK_MS;
  if (!open && !grace)
    throw override('A requester files an open request or an erasure inside its grace.');
}

/** A withdraw reaches an open request, or an erasure inside its grace that has erased nothing. */
function requesterWithdrawable(where: Record<string, unknown>, now: number): void {
  const keys = Object.keys(where).sort().join();
  if (where.state === 'open' && keys === 'id,state,user_id') return;
  const lease = where.erase_lease_until;
  if (
    where.state === 'erasing' &&
    where.phase === 'passes' &&
    where.erase_last_at === null &&
    keys === 'erase_last_at,erase_lease_until,id,phase,state,user_id' &&
    lease instanceof Cond &&
    lease.kind === 'gt' &&
    typeof lease.value === 'number' &&
    lease.value >= now - CLOCK_SLACK_MS
  )
    return;
  throw override('A requester withdraws an open request or an erasure inside its grace.');
}

/** The person owns, or holds at a verified email, at least one pass in the grant's org. */
export const requesterHoldsPass = (userId: string): GrantCond =>
  tenantSql(
    `(SELECT COUNT(*) FROM passes x WHERE x.org_id = {org}
      AND (x.owner_user_id = ? OR x.holder_email IN (SELECT email FROM user_emails WHERE user_id = ?))) > 0`,
    [userId, userId],
  );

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
  lineage: Lineage,
): void {
  const p = input.principal;
  if (p.kind !== 'requester') return;
  requesterBind(input, table, options.parents, 0);
  if (options.columns.some((c) => !PASS_COLUMNS.includes(c)))
    throw override(`A requester's pass rows set only ${PASS_COLUMNS.join(', ')}.`);
  const rows = options.rows ?? [options.values ?? []];
  // The erase job skips its change-of-hands check on a null fence.
  const at = options.columns.indexOf('fence');
  if (at < 0 || rows.some((r) => typeof r[at] !== 'string' || r[at] === ''))
    throw override('A requester names a fence for every pass row.');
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
  lineage.assert('lineage', when);
}
