/**
 * The one guard for staff authority. A practice staff row is usable in Test only; any other mode,
 * including one that is missing or unknown, is Live and never matches a practice row. Every read that
 * grants staff authority (sign-in, PIN, badge, approval, override, roster) goes through this.
 */
export type StaffMode = 'live' | 'test';

export const staffUsableIn = (mode: unknown): StaffMode => (mode === 'test' ? 'test' : 'live');

/** SQL condition for a `scan_staff` row (optionally aliased): practice rows match in Test only. */
export const staffUsableSql = (mode: unknown, alias = ''): string =>
  staffUsableIn(mode) === 'test' ? '1 = 1' : `${alias ? `${alias}.` : ''}practice = 0`;

/** The same guard where the mode is a SQL expression (a joined scanner, session or override row). Unknown values are Live. */
export const staffUsableAs = (modeExpr: string, alias = ''): string =>
  `(${alias ? `${alias}.` : ''}practice = 0 OR ${modeExpr} = 'test')`;
