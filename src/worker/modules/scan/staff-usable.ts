/**
 * The one guard for staff authority. A practice staff row is usable in Test only; any other mode,
 * including one that is missing or unknown, is Live and never matches a practice row. Every read that
 * grants staff authority (sign-in, PIN, badge, approval, override, roster) goes through this.
 */
export type StaffMode = 'live' | 'test';

/** A mode, or a mode with the scanner it is used on: a practice row then also has to belong to that scanner's session. */
export type StaffScope = unknown;

export const staffScope = (mode: unknown, scannerId: string | null | undefined): StaffScope => ({
  mode,
  scannerId: scannerId ?? null,
});

const isScope = (v: unknown): v is { mode: unknown; scannerId: string | null } =>
  typeof v === 'object' && v !== null && 'mode' in v;

export const staffUsableIn = (mode: unknown): StaffMode =>
  (isScope(mode) ? mode.mode : mode) === 'test' ? 'test' : 'live';

/** The user who created the scanning session this scanner sits in; NULL when there is none. */
const sessionCreatorOf = (scannerIdExpr: string) =>
  `(SELECT ss.created_by FROM scanning_devices sd JOIN scanning_sessions ss ON ss.id = sd.session_id AND ss.org_id = sd.org_id WHERE sd.scanner_id = ${scannerIdExpr})`;

/** Sam (no creator) is usable on any Test session; another practice row only on a session its creator made. Fails closed. */
const ownedBySession = (col: string, creatorExpr: string) =>
  `(${col} IS NULL OR ${col} = ${creatorExpr})`;

/** SQL condition for a `scan_staff` row (optionally aliased): practice rows match in Test only, and on the creator's session. */
export const staffUsableSql = (mode: StaffScope, alias = ''): string => {
  const col = alias ? `${alias}.` : '';
  if (staffUsableIn(mode) !== 'test') return `${col}practice = 0`;
  // A bare mode re-reads a row already bound to a verified sign-in; a scope is what selects who may sign in.
  if (!isScope(mode)) return '1 = 1';
  const creator = mode.scannerId ? sessionCreatorOf('?') : 'NULL';
  return `(${col}practice = 0 OR ${ownedBySession(`${col}created_by`, creator)})`;
};

/** The values for the `?` that `staffUsableSql` leaves for a scope's scanner id; empty for a bare mode. */
export const staffUsableParams = (mode: StaffScope): string[] =>
  isScope(mode) && staffUsableIn(mode) === 'test' && mode.scannerId ? [mode.scannerId] : [];

/** The same guard where the mode is a SQL expression (a joined scanner, session or override row). Unknown values are Live. */
export const staffUsableAs = (modeExpr: string, alias = '', scannerIdExpr?: string): string => {
  const col = alias ? `${alias}.` : '';
  const creator = scannerIdExpr ? sessionCreatorOf(scannerIdExpr) : 'NULL';
  return `(${col}practice = 0 OR (${modeExpr} = 'test' AND ${ownedBySession(`${col}created_by`, creator)}))`;
};

/** Who reads the roster: a practice row shows to the learner who made it, in Test only. */
export interface StaffViewer {
  userId: string;
  mode: unknown;
}

/** Roster condition for `scan_staff` (aliased): plain accounts, plus the viewer's own practice row in Test. */
export function staffRosterSql(viewer: StaffViewer | undefined, alias = 'st') {
  if (viewer && staffUsableIn(viewer.mode) === 'test')
    return { sql: `(${alias}.practice = 0 OR ${alias}.created_by = ?)`, params: [viewer.userId] };
  return { sql: `${alias}.practice = 0`, params: [] as string[] };
}
