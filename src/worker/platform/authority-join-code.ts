// The join-code principal: a device holding a live door join code adds itself to that scanning session.

import { AuthorityError } from './authority-error.ts';
import type { Binds, GrantScope, Principal } from './authority-principal.ts';

/**
 * The one purpose a join code holds, and the tables it may write (audit rows are always allowed).
 *
 * Why a principal of its own: the device has no account, no scanner row and no link, so no other
 * principal fits, and the join must not run as `system`. The actor row is the code row (its id, org,
 * door and mode, read at commit): live (not revoked, not expired), the door active, the org active.
 * The target is the scanner id. It inserts one `scan` scanner and its device row at the code's door,
 * or claims one unpaired Scanner row the door already has (credential columns only, never a revoke),
 * and does nothing else. After the join the device runs as an ordinary `scanner`.
 */
export const JOIN_CODE_PURPOSE = 'org_mode.scan.join_code.join';
export const JOIN_CODE_TABLES: readonly string[] = ['scanners', 'scanning_devices'];

type JoinCode = Extract<Principal, { kind: 'join_code' }>;

const refuse = (message: string) => new AuthorityError('GRANT_BAD_PRINCIPAL', message);
const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

/** The actor row. A staff-family code only: a guest code needs its own screen and setup rows. */
export function joinCodeActorSql(
  p: JoinCode,
  now: number,
  b: Binds,
  developerTestOnly: (orgAlias: string, modeSql: string) => string,
): string {
  // Binds are positional: bind in the order the text uses them.
  return `SELECT jc.org_id AS org_id, jc.mode AS mode,
    CASE WHEN jc.revoked_at IS NULL AND jc.expires_at > ${b.bind(now)} AND jc.family = 'staff'
      AND jc.session_id = ${b.bind(p.sessionId)} AND jc.mode = ${b.bind(p.mode)}
      AND ss.status = 'active' AND ss.deleted_at IS NULL AND ss.archived_at IS NULL
      AND ${developerTestOnly('o', 'jc.mode')} THEN 1 ELSE 0 END AS actor_ok,
    CASE WHEN o.status = 'active' THEN 1 ELSE 0 END AS org_ok,
    NULL AS limit_key
    FROM scan_join_codes jc
    JOIN orgs o ON o.id = jc.org_id
    JOIN scanning_sessions ss ON ss.id = jc.session_id AND ss.org_id = jc.org_id
    WHERE jc.id = ${b.bind(p.codeId)} AND jc.org_id = ${b.bind(p.orgId)}`;
}

export function assertJoinCodeGrant(
  scope: GrantScope,
  p: Principal,
  input: { purpose: string; target?: string | undefined; tables?: readonly string[] | undefined },
): void {
  if (p.kind !== 'join_code') {
    if (input.purpose === JOIN_CODE_PURPOSE)
      throw refuse(`${JOIN_CODE_PURPOSE} is held by a join code only.`);
    return;
  }
  if (scope !== 'org_mode' || input.purpose !== JOIN_CODE_PURPOSE)
    throw refuse(`A join code holds ${JOIN_CODE_PURPOSE} only.`);
  if (input.target === undefined) throw refuse("A join code grant's target is the scanner id.");
  if (!input.tables || input.tables.some((t) => !JOIN_CODE_TABLES.includes(t.toLowerCase())))
    throw refuse('A join code grant lists tables, all of them in the join code tables.');
}

/** A join code inserts, or claims one scanner row: `verb` is null for an insert. */
export function joinCodeGuard(p: Principal, verb: string | null, table: string): void {
  if (p.kind !== 'join_code' || verb === null) return;
  if (verb === 'updating' && table.toLowerCase() === 'scanners') return;
  throw override(`A join code grant only inserts or claims its own device, not ${verb}.`);
}

/** A device lives at most this long on one credential (DEVICE_MAX_MS, with a day's room). */
const CREDENTIAL_MAX_MS = 181 * 86_400_000;
/** The only columns a join code writes: the credential, the name and the settings. No level, owner, revocation or binding. */
const SCANNER_INSERT = [
  'id',
  'kind',
  'device_role',
  'name',
  'settings',
  'time_zone',
  'created_at',
  'updated_at',
  'token_prefix',
  'token_hash',
  'csrf_secret',
  'paired_at',
  'paired_label',
  'expires_at',
  'last_seen_at',
  'contact_at',
];
/** What claiming an unpaired row sets (the code on its screen goes with it) and what the row must still be. */
const CLAIM_SET = [
  ...SCANNER_INSERT.slice(8),
  'updated_at',
  'pair_code_hash',
  'pair_expires_at',
  'pair_created_by',
  'contact_prev_at',
  'online_since',
];
/** The staff binding a claim clears (`CLEAR_STAFF_BINDING`): any `staff_*` column, to null (the epoch to 0). */
const isStaffBinding = (c: string) => c.startsWith('staff_');
const CLAIM_WHERE = [
  'id',
  'kind',
  'device_role',
  'token_hash',
  'paired_at',
  'revoked_at',
  'replaces_id',
];
const DEVICE_INSERT = ['scanner_id', 'session_id', 'device_key', 'surface', 'effective_surface'];

function only(cols: string[], allowed: string[], what: string): void {
  const bad = cols.find((c) => !allowed.includes(c));
  if (bad !== undefined) throw override(`A join code does not write ${what}.${bad}.`);
}

function claimBind(
  target: string | undefined,
  named: Record<string, unknown>,
  set: Record<string, unknown>,
  now: number,
): void {
  only(Object.keys(named), CLAIM_WHERE, 'scanners');
  only(
    Object.keys(set).filter((c) => !isStaffBinding(c)),
    CLAIM_SET,
    'scanners',
  );
  for (const [c, v] of Object.entries(set))
    if (isStaffBinding(c) && v !== (c === 'staff_auth_epoch' ? 0 : null))
      throw override(`A join code clears ${c} when it claims a row.`);
  for (const c of ['contact_prev_at', 'online_since'])
    if (c in set && set[c] !== null)
      throw override(`A join code clears ${c} when it claims a row.`);
  if (named.id !== target) throw override('A join code claims its own scanner: id is the target.');
  if (named.device_role !== 'scan' || named.kind !== 'device')
    throw override('A join code claims a scan device only.');
  // Still unpaired, unrevoked and not a replacement: a claim never takes a device someone holds.
  for (const c of ['token_hash', 'paired_at', 'revoked_at', 'replaces_id'])
    if (named[c] !== null) throw override(`A join code claims a row whose ${c} is empty.`);
  for (const c of ['pair_code_hash', 'pair_expires_at', 'pair_created_by'])
    if (set[c] !== null) throw override(`A join code clears ${c} when it claims a row.`);
  const expires = set.expires_at;
  if (typeof expires !== 'number' || expires <= now || expires > now + CREDENTIAL_MAX_MS)
    throw override('A join code sets a credential expiry within the device limit.');
}

/**
 * The write is the grant's scanner (target) at the code's door: a staff-family device on the phone
 * surface, or the claim of an unpaired one. True for a claim: the grant then also proves the row is
 * this door's, a Scanner, and not an admin's own session.
 */
export function joinCodeBind(
  { principal: p, target }: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  { from, set, inc }: { from?: unknown; set?: Record<string, unknown> | undefined; inc?: unknown },
  now = 0,
): boolean {
  if (p.kind !== 'join_code') return false;
  if (from !== undefined || inc !== undefined)
    throw override('A join code writes its own values; it copies no row.');
  const t = table.toLowerCase();
  if (set !== undefined) {
    if (t !== 'scanners') throw override(`A join code does not update ${table}.`);
    claimBind(target, named, set, now);
    return true;
  }
  if (t === 'scanning_devices') {
    only(Object.keys(named), DEVICE_INSERT, 'scanning_devices');
    if (
      named.scanner_id !== target ||
      named.session_id !== p.sessionId ||
      named.surface !== 'phone' ||
      named.effective_surface !== 'phone'
    )
      throw override(
        'A join code inserts its own device: scanner_id is the target, session_id the door, a phone surface.',
      );
    return false;
  }
  if (t !== 'scanners') throw override(`A join code does not write ${table}.`);
  only(Object.keys(named), SCANNER_INSERT, 'scanners');
  if (named.id !== target) throw override('A join code inserts its own scanner: id is the target.');
  if (named.device_role !== 'scan' || named.kind !== 'device')
    throw override('A join code joins a scan device only.');
  const expires = named.expires_at;
  if (typeof expires !== 'number' || expires <= now || expires > now + CREDENTIAL_MAX_MS)
    throw override('A join code sets a credential expiry within the device limit.');
  return false;
}
