// The staff-link principal: a signed-in person joining one scanning session as their linked staff row.

import { staffUsableSql } from '../modules/scan/staff-usable.ts';
import { AuthorityError } from './authority-error.ts';
import type { Binds, GrantScope, Principal } from './authority-principal.ts';

/**
 * The one purpose a staff link holds, and the tables it may write (audit rows are always allowed).
 *
 * Why a principal of its own: the person has no membership, so no membership or key principal fits, and
 * the join must not run as `system`. The actor row proves the link, the Polaris ID session and the org;
 * the target is the new scanner id. It inserts one `scan` scanner, its device row, or rebinds
 * its own device, and does nothing else. After the join the device runs as an ordinary `scanner`.
 */
export const STAFF_LINK_PURPOSE = 'org_mode.scan.staff_link.join';
export const STAFF_LINK_TABLES: readonly string[] = ['scanners', 'scanning_devices'];

type StaffLink = Extract<Principal, { kind: 'staff_link' }>;

const refuse = (message: string) => new AuthorityError('GRANT_BAD_PRINCIPAL', message);
const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

/**
 * The actor row. `oidc`, or an org sign-on session scoped to this org, keeps break-glass, email and other orgs' sessions out; the staff row must be this
 * user's, in this org and live; the org is active and `standard` (no sandbox, developer or personal org).
 */
export function staffLinkActorSql(p: StaffLink, now: number, b: Binds): string {
  // Binds are positional: bind in the order the text uses them (mode, session, link, org).
  const mode = b.bind(p.mode);
  const session = `EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id_hash = ${b.bind(p.sessionIdHash)} AND s.user_id = ${b.bind(p.userId)} AND u.status = 'active'
        AND (s.amr = 'oidc' OR (s.amr = 'org_sso' AND s.scope_org_id = o.id)) AND s.revoked_at IS NULL
        AND s.expires_at > ${b.bind(now)} AND s.idle_expires_at > ${b.bind(now)})`;
  const link = `EXISTS (SELECT 1 FROM scan_staff st
      WHERE st.id = ${b.bind(p.staffId)} AND st.org_id = o.id AND st.user_id = ${b.bind(p.userId)}
        AND st.disabled_at IS NULL AND ${staffUsableSql(p.mode, 'st')})`;
  return `SELECT o.id AS org_id, ${mode} AS mode,
    CASE WHEN ${session} AND ${link} THEN 1 ELSE 0 END AS actor_ok,
    CASE WHEN o.status = 'active' AND o.kind = 'standard' AND o.personal_user_id IS NULL THEN 1 ELSE 0 END AS org_ok,
    NULL AS limit_key
    FROM orgs o WHERE o.id = ${b.bind(p.orgId)}`;
}

export function assertStaffLinkGrant(
  scope: GrantScope,
  p: Principal,
  input: { purpose: string; target?: string | undefined; tables?: readonly string[] | undefined },
): void {
  if (p.kind !== 'staff_link') {
    if (input.purpose === STAFF_LINK_PURPOSE)
      throw refuse(`${STAFF_LINK_PURPOSE} is held by a staff link only.`);
    return;
  }
  if (scope !== 'org_mode' || input.purpose !== STAFF_LINK_PURPOSE)
    throw refuse(`A staff link holds ${STAFF_LINK_PURPOSE} only.`);
  if (input.target === undefined) throw refuse("A staff link grant's target is the scanner id.");
  if (!input.tables || input.tables.some((t) => !STAFF_LINK_TABLES.includes(t.toLowerCase())))
    throw refuse('A staff link grant lists tables, all of them in the staff link tables.');
}

/** What a staff link may do at all: insert, or update a scanner. `verb` is null for an insert. */
export function staffLinkGuard(p: Principal, verb: string | null, table: string): void {
  if (p.kind !== 'staff_link' || verb === null) return;
  if (!(verb === 'updating' && table.toLowerCase() === 'scanners'))
    throw override(`A staff link grant only joins its own scanner, not ${verb}.`);
}

/** A device lives at most this long on one credential (DEVICE_MAX_MS, with a day's room). */
const CREDENTIAL_MAX_MS = 181 * 86_400_000;
/** The new credential and the fresh binding: what a join sets on its own device. */
const CREDENTIAL = [
  'token_prefix',
  'token_hash',
  'csrf_secret',
  'paired_at',
  'paired_label',
  'expires_at',
  'last_seen_at',
  'contact_at',
];
const BINDING = [
  'staff_id',
  'staff_via',
  'staff_auth_epoch',
  'staff_since',
  'staff_seen_at',
  'staff_confirmed_at',
  'staff_until',
  'staff_ended_by',
  'staff_ended_at',
];
/** The only columns a staff link writes: nothing about level, ownership, revocation or the admin. */
const SCANNER_INSERT = [
  'id',
  'kind',
  'device_role',
  'name',
  'settings',
  'time_zone',
  'created_at',
  'updated_at',
  ...CREDENTIAL,
  ...BINDING,
];
/** A rebind also clears what a badge or step-up left, and the previous contact marks. */
const SCANNER_REBIND = [
  ...SCANNER_INSERT.filter((c) => !['id', 'kind', 'device_role', 'created_at'].includes(c)),
  'contact_prev_at',
  'online_since',
  'staff_badge_id',
  'staff_badge_credential_generation',
  'staff_badge_lifecycle_generation',
  'staff_level',
  'staff_step_level',
  'staff_step_seen_at',
];
const DEVICE_INSERT = [
  'scanner_id',
  'session_id',
  'staff_user_id',
  'device_key',
  'surface',
  'effective_surface',
  'capabilities',
  'reported_at',
];

/** A join starts at the lowest assurance: no level, step-up, badge, end or until, and its marks are this moment. */
const nulled = (c: string) =>
  c === 'staff_level' ||
  c === 'staff_until' ||
  c.startsWith('staff_step_') ||
  c.startsWith('staff_badge_') ||
  c.startsWith('staff_ended_');
const MARKS = ['staff_since', 'staff_seen_at', 'staff_confirmed_at'];
/** The grant's clock is read just after the credential's, so a mark may trail it by this much. */
const MARK_SLACK_MS = 60_000;

const REBIND_NULLED = [
  'staff_level',
  'staff_step_level',
  'staff_step_seen_at',
  'staff_badge_id',
  'staff_badge_credential_generation',
  'staff_badge_lifecycle_generation',
];

function pinBinding(values: Record<string, unknown>, now: number, rebind = false): void {
  if (rebind) {
    const missing = [...REBIND_NULLED, ...MARKS].find((c) => !(c in values));
    if (missing !== undefined) throw override(`A staff link rebind sets ${missing}.`);
  }
  for (const [column, value] of Object.entries(values)) {
    if (nulled(column) && value !== null) throw override(`A staff link joins with ${column} null.`);
    if (
      MARKS.includes(column) &&
      (typeof value !== 'number' || value > now || value < now - MARK_SLACK_MS)
    )
      throw override(`A staff link joins with ${column} at the time of the join.`);
  }
}

function only(cols: string[], allowed: string[], what: string): void {
  const bad = cols.find((c) => !allowed.includes(c));
  if (bad !== undefined) throw override(`A staff link does not write ${what}.${bad}.`);
}

/**
 * The write is the grant's scanner (target) and names this staff row, or the person's own device row.
 * Returns true for a rebind: the caller then asserts the scanner is this person's device in the grant's batch.
 */
export function staffLinkBind(
  { principal: p, target }: { principal: Principal; target?: string | undefined },
  table: string,
  named: Record<string, unknown>,
  {
    from,
    set,
    inc = [],
  }: { from?: unknown; set?: Record<string, unknown> | undefined; inc?: string[] | undefined },
  now = 0,
): boolean {
  if (p.kind !== 'staff_link') return false;
  if (from !== undefined) throw override('A staff link writes its own values; it copies no row.');
  const t = table.toLowerCase();
  if (t === 'scanning_devices') {
    only(Object.keys(named), DEVICE_INSERT, 'scanning_devices');
    if (
      set !== undefined ||
      named.scanner_id !== target ||
      named.staff_user_id !== p.userId ||
      named.session_id !== p.scanningSessionId
    )
      throw override(
        'A staff link inserts its own device: scanner_id is the target, staff_user_id the user, session_id the session.',
      );
    return false;
  }
  if (t !== 'scanners') throw override(`A staff link does not write ${table}.`);
  const expires = (set ?? named).expires_at;
  if (
    expires !== undefined &&
    (typeof expires !== 'number' || expires <= now || expires > now + CREDENTIAL_MAX_MS)
  )
    throw override('A staff link sets a credential expiry within the device limit.');
  if (set === undefined) {
    only(Object.keys(named), SCANNER_INSERT, 'scanners');
    if (named.staff_via !== undefined && named.staff_via !== 'link')
      throw override("A staff link joins with staff_via 'link'.");
    if (named.id !== target || named.staff_id !== p.staffId)
      throw override(
        'A staff link inserts its own scanner: id is the target, staff_id the staff row.',
      );
    if (named.device_role !== undefined && named.device_role !== 'scan')
      throw override('A staff link joins a scan device only.');
    if (named.kind !== undefined && named.kind !== 'device')
      throw override('A staff link joins a device only.');
    pinBinding(named, now);
    return false;
  }
  if (inc.some((c) => c !== 'setup_revision'))
    throw override('A staff link increments only the setup revision.');
  only(Object.keys(set), SCANNER_REBIND, 'scanners');
  if (set.staff_via !== undefined && set.staff_via !== 'link')
    throw override("A staff link joins with staff_via 'link'.");
  pinBinding(set, now, true);
  if (named.id !== target || (set.staff_id !== undefined && set.staff_id !== p.staffId))
    throw override(
      'A staff link rebinds its own scanner: id is the target, staff_id its staff row.',
    );
  return true;
}
